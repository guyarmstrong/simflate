# Build log

Newest first. One entry per session: what Guy asked for, what was built, what
changed underneath, and how it was checked.

---

## Session 78 · 2026-12-22 · Stop at limit: no false limits on flat pieces, check B only; 2.0 work merged into v2-thickness; tidy-up (branch v2-thickness)

**Guy asked for:** the s77 job 1 (Stop at limit lets the form grow past the limit); a fresh start in the standard lighting, Studio as the standard with a white sweep in Scenes; compare Stop at limit on 2D and 3D. When it turned out the check mistook slow settling for a runaway (the check was made for 600 mm balls, s70): a stricter check side by side (A / B), then **B only**. Then: the switch was missing for flat pieces; a rectangle at p67 said "at limit" and higher pressure gave a higher limit; does Stop off change anything (no: checked in code). End of session: merge the branches, tidy up, move loose files out of the code. VS Code crashed mid-session (14:12); the chat was recovered from its .jsonl and carried on here.

- **Lighting (bf9ab67, 0fedf7f):** a fresh start (no file opened) opens in the standard lighting, not the last session's; the standard is now Studio, its background a white sweep in Scenes (Inflate / Forms stay dark). Not yet looked at by Guy.
- **Limit check B (82496d1):** `Settings::limit_rev` (0 = A, 1 = B). B on Fast uses Static's rule: 4 frames' growth >= 0.9 of the 4 before, three windows running, after 17 frames at full pressure. The s77 standards (0.5 mm, Character 100, p89) settle at ~0.85 a window, which A (>= 0.8) took for a runaway.
- **Switch on flat pieces (4b73fb0):** Stop at limit lived only in the 3D branch of `InflatePanel.tsx`; now one `stopAtLimitRows` block under Character in both. Vacuum greying only for 3D.
- **B only (9b7d6a8):** A / B row removed; the app always sends `limitRev: 1` (`presets.ts`), CLI default `limit_rev` 1 (`--limit-rev 0` still gives A for comparisons).
- **B counts from the growth's peak (084683d):** a flat sheet keeps speeding up ~10 frames after full pressure (frame 8), and B's window took that plus the first slow decay for a runaway (Guy's 611 x 382 rectangle at p67: "limit" from frame 16, eased to 55.5, 89.9 mm). `limit_peaked` (solver.rs, solid.rs): Fast B counts frames only once 4 frames' growth falls. Static untouched. Stop off: shape unchanged (only the timeline's limit mark can move).
- **Branches:** `v2-thickness` fast-forwarded to `solids-2.0` (441 commits) and pushed; this folder is on `v2-thickness`. Worktrees `simflate-hard-wt`, `simflate-stiff-wt` removed; 12 merged local branches deleted. `v3-speed` (worktree `simflate-speed-wt`, 1 commit + uncommitted Static speed edits, Nov 29) kept, parked.
- **Loose files:** moved into `Project files (not in git)/` (ignored): Sample projects (Synergy NETPark, 341 MB), Client documents (Steve's Suggested features Rev H and I), Reference photos/Vacuum form. Leftover `docs/next-session/weld-methods/blown_wasm.before.wasm` deleted.
- **Checked:** in AI windows on the WebAssembly solver, standard settings: rectangle 611 x 382 at p30 / p67 / p89 holds (12.0 / 120.8 / 179.9 mm); Guy's window at p100: 197 mm, settled, split risk green, no limit (right: a flat pillow stiffens). Football 600 p100 caught, 124.7 L (Reference ~124); geodesic caught, 110.6 L (was 105.3); L-shape Character 30 ramp catch unchanged (64.2). Table in TUNING_LOG. Housekeeping green (62 Rust tests, tsc, wasm, CLI).

---

## Session 77 · 2026-12-22 · Opening files fixed, Endless per scene, faster Scenes, AI gaps, new standard settings and cameras (branch solids-2.0)

**Guy asked for:** fix the two s76 bugs (.simscene open, instanced CAD split) and a new one (opening an Endless project stripped its Endless group); then, as they came up: the most memory-efficient split; projects open in the lighting they were saved with; old projects without Endless; Endless props saved by reference; a model with repeated parts floating 100 mm up; a new scene starts in Studio; Endless leaves nothing behind; the five AI gaps; the faster Scenes switch; menus and materials ready before the first visit (not the lighting choice); nothing blocking (decode in parallel); release the kept Scenes view when away; then a run of "stray settings": a new file must start from standard lighting, settings, finish and camera; Free camera always there at a standard place; 50 mm standard lens; standard 0.5 mm / Character 100 / pressure 89 / Game engine V2 without collisions; weld fillet linked to thickness with a reset arrow; welds Rev B / Wrapped when turned on; White as the standard lighting. Guy asked to discuss before changing things mid-talk.

- **Opening files (d5bcdf6, 11627ed):** `newProject()` returns a promise for its clearings (library, models) and File → Open / `open_project` / `new_drawing` await it before bringing a .simscene / .simform in. `library.load()` at start-up now merges and save / releaseFile wait for it (`ready`): forms were lost when a project opened in a window's first moment.
- **Endless (3a5d87e, aa18119, 3a88053):** a project saves its Environment tab (`StudioFile.screen`) and opens in it; `keepOpenedDome` keeps or picks the scene's dome, or leaves Endless for a project without one. A new project turns Endless off. Endless pack models are saved by reference (no data; fetched from `/endless/props/` on open): Guy's 78 MB test file saved as 58 MB. Switching to a scene without an Endless group leaves Endless; a brand-new empty scene goes to Studio.
- **Repeated CAD parts (83bcf53, 611fac3):** split parts of an EXT_mesh_gpu_instancing model stay `InstancedMesh` sharing the source's matrices (no copies); exports (OBJ, KeyShot, SketchUp …) write every copy; `sample()` samples each copy, so the model rests on the floor (it floated by the copies' spread).
- **AI gaps from the s72 audit (0b7a3e6):** solid_edit `part_names`, `move_lines`, `outline` (extrudes); draw_3d `xray`, `size_tags`; solid_export `flat_settings` (thickness, bend radius, K-factor, relief, kerf, seams, sheet, copies, export choices), kept like the panel's; undo and scene_undo `list` and `back_to` (`historyView`).
- **Faster Scenes (015e67e, e7bb257):** the Scenes `Viewport3D` is built once and kept (portal into a host div, `active` prop, drawing stopped while hidden, globals re-claimed when shown); released after 10 minutes away (any scenes change restarts the wait).
- **Preload (c5d4654, e7bb257):** after 3 s and only while idle (no input 3 s, no run, window visible), lighting balls then material balls are drawn; lighting balls kept in IndexedDB so later sessions show them at once. HDR / EXR files are decoded in a worker (`viewer/hdriWorker.ts`): the loft file froze the app 186 ms before; pixels identical.
- **New file and saved view (30b677f, d001998, 07b2408, 9a115d2):** a new file (and an older project saved without lighting) starts in **White** lighting with standard shadows, AO, pieces reflecting, lens and DOF, the standard inflation settings and finish; those view settings are now saved with each project (`StudioFile.view`). Opening or starting a file no longer shows it unsaved (solids load and the lighting reset marked it dirty).
- **Cameras (c9a11ed, 17293f5):** "Free view" is now **Free camera**, always first. A new scene / new file opens it at the standard three-quarter view, **50 mm** lens (`STANDARD_FOV`), fitted to the scene; a project saved through a camera reopens through it; Free camera with nothing to go back to does the standard start. `frameCamera` scales its distance with the lens; scenes open fitted (`fitTo`), the old framing cropped wide pieces. 3D Draw, Inflate and Forms keep their ~38 mm view.
- **Standard settings (329cb02, 96d2c4d):** 0.5 mm, Character 100, pressure 89 (kept: at 100 a U clips into itself, s42), Game engine V2 without collisions; welds Rev B, Wrapped on 3D forms when turned on. Weld fillet follows the thickness (1.5 x) until typed; a reset arrow links it again. Older saves keep 1 mm / Character 30 / 1.5 mm fillet, Rev A / original welds; a saved fillet not matching its thickness counts as typed.
- **Stop at limit (looked at, not changed):** works as built (Guy's 532 x 411 rectangle: limit frame 60, eased 89 to 86, ended frame 110) but the easing lets the form grow past the limit. Proposed for s78: end the run at the limit frame.
- **Checked:** tsc after every change; housekeeping green (62 Rust tests, wasm, CLI). Each fix tested in AI windows (windows ai-1 … ai-33), never Guy's: .simscene / .simform open and save with forms and models; Endless copy of Guy's project 983 items / 78 Endless after open and save from Studio and Park windows; instanced test GLB 4 copies after split, OBJ 10 boxes at the right centres; floor at z 0; AI tools each run; Scenes switch at once with full-quality frame, item bounds, render and inflate; preload complete after ~50 s idle; new file lighting / settings / finish / camera reset and saved projects restored; camera reopen and new-scene start read back through set_camera; weld style popup Rev B + Wrapped; weld fillet typed / thickness change / reset.

---

## Session 76 · 2026-12-16 · Endless as a Background choice, its own locked group, saved environments that don't change by accident, Web 3D preview (branch solids-2.0)

**Guy asked for:** tidy the UI around the Endless scenes (talked through first, short answers): Endless as a fifth Background choice with a 2 x 2 dome picker below; picking a dome switches the HDRI to its best match, then matching HDRIs are only recommended ("Best with <dome>" heading, arrows step through them, amber dot on a mismatch, imported HDRIs never regrouped); a saved environment is everything on the tab and must not change by accident; the dome's sky, ground and props in a clearly labelled locked group at the bottom of the tree (hide, materials, sky brightness, ground tint and brightness; edits go with the dome); City day and night share props, Park has none; leaving Endless takes it all away and puts the lighting back; exports get an Include environment tick; AI tools do everything; Endless in the Web 3D preview.

- **Background row (2ba5de2):** Studio | HDRI | Endless | Clear | Colour; Colour shows its swatch below, Endless a 2 x 2 dome picker with thumbnails (`ui/public/endless/thumbs/`). Old Endless / Place / Picture / Ground / Horizon / Glow rows gone. Rules in `viewer/endlessPick.ts` (`setEndless`, `leaveEndless`, `pickDome`), shared with the AI tools: picking a dome keeps a fitting HDRI, else the last one used with that dome (`endlessHdri`), else the first of its group; leaving Endless restores HDRI, rotation, height, brightness, edges, warmth (`endlessBefore`). HDRI drop-down: "Best with <dome>", a line, the rest; arrows only through the best; amber dot "Doesn't match <dome>".
- **Saved environments (c3577d0):** a change on screen no longer rewrites the picked environment: it marks it with a dot and shows Save / Save as new / Revert on its row (`envChanged`, `updateEnvironment`, `revertEnvironment`); picking another drops the change. Batch renders and the AI's render_batch put the tab back exactly, unsaved changes included (`screen` / `restoreScreen`).
- **Endless group (ffaaffc, bd036e4):** "Endless · <dome>" last in the tree, locked (lock icon instead of the bin, no move handles, not dragged, no group / copy / split / delete), left out of Fit: Sky (brightness), Ground (grass or paving: eye, tint, brightness, the picture's floor through the fade follows), Props (City only, from `public/endless/packs/city.json`, Guy's s75 layout, models in `public/endless/props`). Built by `state/endlessPack.ts`; another dome or Endless off removes them and their models with any edits. The view now shows the sky with Endless on whatever the backdrop underneath was (it went black).
- **Exports (2efb858):** the Endless group and the dome's ground go into KeyShot, SketchUp, Rhino, OBJ, STEP, STL, 3MF only with Include environment ticked (shown while Endless is on); the dome's ground used to slip into exports.
- **AI tools (cfc72e3, 7140f59):** set_lighting background "endless" and endless_dome follow the panel's rules; get_scene says background endless, hdri_matches_dome, environment_changed, marks endless items with brightness / tint; environment update / revert; scene_update_items brightness / tint on the Endless rows; export_scene include_environment. Removed: endless_horizon, endless_blend, endless_picture, endless_ground (unused).
- **Web 3D preview (a4f4f15):** the dome's sky baked as one 4096 x 2048 panorama from the middle (the dome draws by direction only, so it matches from anywhere), its ground as one top-down picture plus a PNG mask (City's ground follows the picture's floor, not a circle); props travel as items, kept out of the size and reflections (`share/endlessBake.ts`, `ShareEnvironment.endless`). Guy: looks good for City night. Known: streaky shadow bands on the baked ground; past the ground's edge the panorama's own floor shows (grey stone below the shop fronts from a high view).
- **Later in s76 (Guy: check the AI has everything, previews and exports, edge cases):** reset icons at the end of the Sky / Ground fields; City umbrellas warmed (one colour for day and night, Guy: good); Night and Park originals copied into `assets/endless/pictures` (rule: every asset in the project, never only in Downloads). Bugs found and fixed: merging scenes copied the other scene's Endless group; copying items to another scene took Endless items; a saved scene kept an older pack (packs now carry a version, checked at start); AI refusals were silent; exports with the environment had lost the dome's ground; Park and Night web previews ended in a hard circle (lawn now fades into the sky). Checked through the AI tools: locks, hide, sky brightness, ground tint, all four domes, OBJ / KeyShot / SketchUp / Rhino / STL / STEP / 3MF with the environment, web previews of all domes.
- **Web 3D preview, last round of s76 (to 2026-12-21):** drawn by the app's own dome code, not baked (e954608); exports wait for the dome and take only its items (8116618); opens on the three-quarter view, camera stops 5 cm off the ground (a177d30); shadow no longer stripes over the grass (1e57f32, Guy: fixed); `?bench` speed check (be17785: Park about 18 ms a frame at 1.5x, lawn surface 11, grass 5; grass split into patches gave nothing, removed). Endless only: the camera now stays within a circle set by the place, not the piece's size (Guy: Park and Night 20 m, a little past the lawn's 18.5 m; City 22.5 m, the edge of its 22.9 m floor, among the props at 19.5 m and beyond; first tried 18 m for all) and turning down stops at the ground instead of sliding under the piece. Tested with a real mouse in headless Chrome on Park, Night, City and a big scene, the camera read at every drawn frame: never past the circle or under 50 mm; without Endless unchanged. Baked shading: the foot of a piece on the Endless ground was bright (`bakeVertexShade` `ground`); the shadow is drawn before the pieces.
- **Hidden items (Guy):** an item whose eye is off, or whose group's is, can't be clicked, double-clicked or right-clicked in the Scenes view (`clickable`, `inView` in Viewport3D.tsx); picked in the tree it still gets its handles and moves.
- **Handover (2026-12-21, Guy: put the rest at the top of the next session):** HANDOFF rewritten with six jobs. Reading the code gave the likely causes of the two bugs: `newProject` clears forms and models in the background after a .simscene's own have come in (File → Open too), and `modelPartBody` drops an instanced mesh's copies. The s72 AI audit's details were never written down, only its five names. Camera check kept as `scripts/endless/preview-camera-check.mjs`.
- **Guy's project:** old City props group, old Night dome and the lawn / grass items removed (983 to 905 items); Guy renamed it Rev B. Old unused models still in its model list (his call).
- **Checked:** tsc clean after each step; housekeeping green (62 Rust tests, wasm, CLI); browser copy and Guy's window screenshots for each step (dome switch, best-with list, changed dot and Revert, City pack 75 items locked, leave Endless 1058 to 983, studio restored, brightness and tint); OBJ count with and without the environment (569.7 M vs 570.1 M triangles); web preview screenshots in headless Chrome.

---

## Session 75 · 2026-12-15 to 16 · City done: one picture, day and night, props, Day | Night and Park | City switches (branch solids-2.0)

**Guy asked for:** make the City good: keep Picture 1's distance from our ground to the dome's edge with far more detail (shops, trees, people, bicycles), nothing on the floor; real 3D props in the foreground like Park and Night (photoreal, cheap, layered near and far, matched to the picture); a night version of the same picture through ChatGPT with the night environments' warm glows; City keeps only picture 5; two switches (Day | Night, Park | City) instead of a fourth dome button; blend the pale planters and umbrella base; a brighter night picture with the original kept beside it; warmer night paving with no grey band in the fade; finally every asset the scene uses committed in one shared folder.

- **The City picture (s75):** ChatGPT re-drew Picture 1 several times; the winner is "European plaza" regenerated on our 1 m grid (v4), then its sharper tiled re-detail (v5, same rows: layout identical, only detail). Building bases at row 0.519, paving step 0.5415; 23 m circle (`wallMm 23000`, `ringMm 22900`), lift 0, no kerb, our paving fades into the picture's floor over the last 5 m. Eye-follow turned off (it squashed / stretched the cafés from low / high cameras). Edges blended with seam.py (edge difference 3.09 to 0.0). Pictures 1 to 4 and older 5 / 6 removed from the app (copies in `Endless dome tests/Old city pictures`); the picture is now `ui/public/endless/city-day.jpg`.
- **City at night (s75):** ChatGPT relit the same picture in the same chat (prompt with the Night dome sky and a tone-mapped Hansaplatz as colour references, `assets/endless/chatgpt/city-night_PROMPT.txt`). Rows measured identical to day. `city-night.jpg` = ChatGPT's original (seam-blended); `city-night-bright.jpg` = gamma 0.75 then x1.12, the one linked (Guy: non-destructive, ship both).
- **Four domes, two switches:** each dome has `time` (day / night) and `place` (park / city). Environment tab: Endless row = switch + Day | Night; new Place row = Park | City. A choice that needs another HDRI group switches to the first HDRI of that group. Night sky and City at night share the 'City at night' HDRI group, so the dome is also stored per lighting (`endlessDome`, render settings + StageSettings; MCP set_lighting `endless_dome`, reported in get_lighting). The Picture row only appears for a dome with several pictures (none now).
- **Night paving colour:** the projected ground takes its colour from the picture's floor (`floorColour`), not from `ground.tint`, so the tint did nothing. New `floorGain` per dome multiplies that colour, and the picture's floor through the fade (`uPicGain`, easing to none at the ring), so there is no grey band. City at night: gain 1.08 / 0.93 / 0.74, measured so our paving matches the picture's floor at the ring (166,125,90). Day unchanged.
- **Props (Guy's project "Endless dome test Rev A", group "City props", not saved: Guy saves):** lamps, bollards (Simflate-made, exported as OBJ), concrete planters (grab3d), café table sets and A-boards (Poly Haven), bicycles, patio and cantilever umbrellas and a park bench (Mint, replaced the broken bench). Layered near and far, umbrellas and A-boards pushed back towards the shops, one CAD umbrella, table and A-board moved beside the picture's café umbrellas. Boxwood pots and lollipop trees tried and removed (unrealistic). Planters and the cantilever umbrella base darkened (GLB copies with tinted vertex colours, `-toned`), swapped in place with model_edit. One scene, two lightings: "City day" and "City night" share every prop.
- **Assets in one place:** `assets/endless/` (README): ChatGPT originals day and night (full PNG), the prompts and the 1 m size guide, every City prop in use (and the toned copies), lamp post and bollard OBJ, SOURCES.txt (sites and licences). Tools in `scripts/endless/` (measuring rows / horizon / profile, seam blend, compare, brighten, tint, fetch, preview sheets). `publish-public.mjs` leaves `assets/endless` out of the public copy.
- **Checked:** tsc clean after every change; housekeeping green (62 Rust tests, wasm 1910 KB, CLI); screenshots in Guy's window from the three-quarter, roadside, Camera 3 and low street views, day and night; Guy looked at each step on screen. runs/ leftovers left (Guy's call, as before).

## Sessions 73 and 74 · 2026-12-14 to 15 · Endless environments: Night, Park, City domes and their grounds (branch solids-2.0)

**Guy asked for:** an "endless" background in Scenes like his NETPark test (a dome whose horizon glow blends into the ground, no visible edge), with its own simple ground (grass for Night and Park, paving for City), the Endless switch and dome choice on one row, then (s74): ComfyUI to make and upscale the dome pictures (installed, then dropped: it overloaded the laptop, all removed), the Night grass no longer repeating, the dark band between the Night lawn and the glow gone, the Night dome lowered to the grass and the Park picture raised. City is next.

- **Endless (s73, viewer/endless.ts, new):** domes chosen by HDRI group (Night: City at night; Park: Outdoors; City: City), each with its own sky picture (`ui/public/endless/`), picture choice for City (1 to 6). Night and Park: the lawn fades into the horizon (Night: the HDRI's glow; Park: the exact picture pixel behind it, "skybox fog"). City: ground projection (floor, wall at the tree line, cap) seen from the picture's eye, with our own paving, an even colour read from the picture and a darker kerb. Built-in ground and instanced low-poly grass (no shadows), Ground switch, Horizon and Glow for Night only. Panel: Endless + dome on one row. MCP set_lighting endless, endless_ground, endless_picture, endless_horizon, endless_blend.
- **Grass repeat (s74):** the built-in grass was a plain three material, so the 2 m photo striped where the light is low; Guy's approved lawn had used the library's anti-repeat hex tiling. Now built through the library (`buildMaterialFrom` in matLibrary.ts) with the lawn's settings; photos moved to `ui/public/materials/endless-grass/`.
- **Night rim (s74):** the fade's strength travelled as fogColor, which three converts to sRGB when drawing to the screen (0.054 arrived as 0.26), so the lawn's edge came out about 5x the sky's far ground: a bright rim against a dark band. Now its own uniform (`endlessGain`). Park was never affected (it fades to the picture, not fogColor).
- **Night dome to the grass (s74):** one drop per frame, from where the lawn's far edge is seen in the camera's facing direction; picture, glow and horizon move down together, tapered to nothing at the zenith. Guy tuned it to 0.79 of the full drop. (Worked per direction first: a seam where the view stops crossing the lawn.)
- **Park raised (s74):** wrapLift -3 (negative = up).
- **HD pictures (s74, from Guy):** Park_360.png as park-sky.png (6144 x 3072, edges already join); Night_Stars.png as night-sky.jpg (JPG q95, 1.7 MB). Night checked against the old picture by shrinking both and sliding one against the other: no sideways or vertical shift, same brightness by row, edge columns differ no more than neighbouring ones. Night picture lift 12 to 9 degrees (Guy: 6 was too much), glow unchanged. Old pictures kept (park-sky-v1/v2, night-sky-v1).
- **Checked:** tsc clean; housekeeping green (62 Rust tests, wasm, CLI). Night and Park checked by Guy in his window from his saved cameras and the overview; pixel readings across the lawn edge confirmed the rim fix. City not revisited this session.
- **ComfyUI (s74):** Comfy Desktop, comfy-cli, comfy-mcp and Ultimate SD Upscale installed, NVIDIA driver updated 511.65 to 621.47 Studio; then Guy dropped ComfyUI and everything Comfy was removed (about 9 GB). The driver stays.

## Session 72 · 2026-12-14 to 15 · Zebra on solids, progressive depth of field, Scenes SketchUp clipboard, form pieces (branch solids-2.0)

**Guy asked for:** zebra read off the mesh (corners, Smooth on / off); the same for exports; snappier depth of field and clearer labels; Ctrl+C / Ctrl+V between Scenes and SketchUp as in 3D Draw; 2D and 3D forms standardised (pieces, Ungroup as in CAD, one material); a clearer Scenes tree for big scenes.

- Zebra: solid seam normals shared (`shareSolidSeams`); stripes in view space. Exports via `exportNormals`. Commits 2d545ae, 025d498.
- Depth of field: progressive still frame, `lensOrder`; Focus point / f-stop. ddbcbff.
- Scenes clipboard: io/sceneClipboard.ts, Rust `skp_clip_put`, `sketchup_clip_skp`. Tested in Guy's window: copy put a 2.2 MB SketchUp copy on the clipboard; pasting it back made a 1744 x 488 x 303 mm model. Not yet tried with SketchUp itself.
- Form pieces: model/formPieces.ts; `SceneItem.formPiece`, `scenes.splitForm`, Ungroup for forms / models; labels re-homed; pieces linked. Checked: s72 zebra seams form split into Box 1, Z hex prism, Z cylinder at their places (get_scene); Guy tested 2D and 3D two-piece forms in his window.
- Weight for 3D (`solidsWeightKg`): 3.51 kg for hex prism + cylinder at 0.66 mm.
- Tree guides (`setGuides`): checked by Guy on Ring plaza (330 items).
- tsc clean throughout; desktop app rebuilt in the Norton-excluded folder. 67aba22.

## Session 66 end · 2026-12-12 · 3D handles, tilted solids, Plane tool, size tags (branch solids-2.0)

**Guy asked for:** handles in 3D that match 2D: move and turn every item in every direction (Shift for steps), solids off the floor and tilted (a solid as a clamp), SketchUp scale grips, align and Scale for several items, size tags you can type into with an eye to hide them; a Plane tool with offset from a face; line ends you can drag; a clearer tree; top bars that squeeze.

- Move-and-turn control for all items but lines (Editor3D `heldTurn`, `transformMany`); `Solid.q` tilt, `turnedSolid` / `turnedBody`; checked with a tsx script (tilted box corners within 0.03 mm, vertical-only turn stays `rot`).
- Scale grips (`gripScale`, `commitGrip`); every solid kind scales linearly with l/w/h (script) except polyhedron (one size, kept even).
- Size tags (`flatDims`, `dimSides`, `placeDims`), line length tag, eye toggle (`useView3d.dims`).
- Align / Scale for several items (`alignMany`, `scaleMany`), one commit each.
- Plane tool and popup (SolidDialog plane rows on one grid, flip and grow buttons), offset plane from the right-click menu, popup stays while picking a face.
- Endpoint drag of a picked line; tree swatches; squeeze bars; crossing ring live.
- Checked: tsc clean throughout; popups and top bar screenshotted off-screen (headless Edge, temporary Vite page); board interactions not tried on screen.
- Open: football / geodesic over-inflation (Reference + Guy), Plane default role, other popups draggable.

## Session 66 · 2026-12-11 · Curved steel: ball blank, rolled flat patterns, STEP curves (branch curves)

- Face limit: smooth groups count once against 64; MAX_FACETS 512 raw facets (solids.ts, solid.rs, import limits).
- Ball blank kind (`ball`, ballGeom): rings (k,0), (1,c), (1,h-c), (k,h) or pointed; side panels named Lower chamfer / Band / Upper chamfer i, smooth within each.
- rolls.ts: smooth groups fitted as cylinder (parallel rulings, Kåsa circle through the corners), cone (rulings meet at a least-squares apex, axis = normal of the corners' direction plane, constant half angle), facets (developable but not round) or two-way (dome: warned). Cached per Solid.
- unfold.ts: resolvePieces makes one rolled piece per group (a piece started on a roll panel becomes it; nothing bends onto it); exact development x = Rθ / polar (s, θ sin α); edges sampled per degree, on a flat neighbour's plane (true ellipse / circle), so discs come out round; trims as before, 0 degree corners inside a roll; outline traced round the piece (unioning STEP sliver triangles lost their tips as "spikes"); overlap test skipped for cylinder / cone; ROLL marks; one letter per seam between a roll and another part; FlatPieceOut.rolled; wizard lists rolled pieces.
- STEP / IGES: readCad keeps each triangle's brep face (geometry.userData.brep); import3d brepSoft marks edges between facets of one brep face soft.
- Tests: scripts/roll-check.mjs (new); STEP via occt test files (rod 15.71 = π·5); flat-sweep findings vary run to run (collectAllBends time budget, also with a pinned clock), so checked directly: same seeded patterns and byte-identical unfold against solids-2.0.

## Session 65 · 2026-12-10 · 3D import roles, clamps in 3D, smooth edges (branch import-roles)

**Guy asked for:** SketchUp (and other model) imports where each part can be Inflate, Rigid or Construction, like 2D's line types; rigid geometry floating in space that the steel stops on (a clamp); clean SketchUp structure rules; then curved panels. Agreed after a long discussion (design: `docs/private/3d-inflator/IMPORT-ROLES-AND-CURVES-2026-12-10.md`, mock artifact). Built autonomously while Guy was away.

- Hidden means left out of the inflation, 2D and 3D (f75c878, on solids-2.0); older files that hide anything get a note.
- SketchUp reader rewritten (`sketchup.rs`): each group / component (nested too) its own item, loose faces joined only where SketchUp shares the edge, tags, soft edges, arcs, loose lines, hidden counted.
- Import dialog (`ui/Import3DDialog.tsx`, `model/import3d.ts`): compact rows in a scroll box, Inflate / Rigid / Constr. / Leave out, preview, guesses (closed = Inflate, else Rigid; tag names pre-set, remembered per tag); Ctrl+V uses it too. One item imports directly.
- Items (`model/bodies.ts`): Rigid and Construction items (any faces, holes, lines). Tree: Clamps and Construction layers, read-only tags (red Rigid on held panels / edges / lines; yellow Clamp), key line. Whole-item type switch, right-click menu, Ctrl+G / Ctrl+Shift+G groups (move together, never joined), bars drawn on items with the Line tool, handles move items up and down too. A clamp crossing steel at the start refuses the run and is marked.
- Solver stops (`solver/stops.rs`): Fast puts points back on their own side of each clamp face after every step and keeps steel edges off bars; Static adds the same as a penalty in its Newton solve (as 2D plates). Reference refuses clamps with a message (not built there yet). Tests `clamp_*`; pictures `clamp_pics` example.
- Offset face (right-click a panel or one-face item): a parallel Construction copy, out + / in -.
- SketchUp copy and 3D Draw .skp export: real faces with holes and bars, each item on a Simflate Inflate / Rigid / Construction tag, read back as the same type. Own copy, paste, Ctrl+D carry items. AI tool `import_3d` (types by name, dry run).
- Smooth edges: panels joined by smooth edges are one sheet (no seam, hinge rests at the drawn angle, one panel against the 24 cap and the pressure scale). Third edge type in the switch and tree; Cylinder and Cone tools (24 sides, smooth sides); SketchUp soft edges come in smooth. Runs without smooth edges unchanged. `ball_pics` example: faceted v smooth.
- Checked: blown-core 59 passed (13 slow ignored, the clamp Static ones pass); app crate checks; tsc clean; headless import / role / cylinder scripts; SketchUp tag round trip test.
- Not done: STEP curved faces as one panel (each triangle is still a face, over 64); flat pattern refusing domes; Reference clamps; checking the smooth cylinder against Reference.

---

## Sessions 60 to 61 (main) · 2026-12-09 · Merges, Steve's Scenes flicker, handoff

- Merged: zebra-sawtooth, solids-reference, mac-sketchup, solids-analysis, solids-quality, skp-copy, fast-accuracy, mac-type (helper entries below). `npm run wasm` after the Rust merges.
- Own fixes: 3D shapes start at 500 mm (a7d88f6); ripple on solids (6a19e28, 046ff7b); draw-in compare by content and reset on New (558f516); saved 3D forms rebuild (2175264); Scenes frame over the full-quality still, "+ Form" hint only when empty (35998b2, Steve Mac 1.2).
- Checked: blown-core tests 56 passed (11 slow ignored); tsc clean; 2D finisher fingerprint unchanged.

## Helper, branch skp-copy · 2026-12-09 · Copy solids in 3D Draw (also for SketchUp)

- **Ctrl+C / Ctrl+X** on picked solids (3D Draw, view or tree) puts two copies on the clipboard (`src-tauri/src/skp_copy.rs`, `ui/src/io/solidClip.ts`): Simflate's own (text "Simflate solids v1" + the solids' JSON, everything kept) and Windows `Sketchup_Data` = u32 copy time (Unix s, LE) + a .skp (`skp_write::sdk::build_faces`: one group per solid, polygon faces, mm, open panels left out, saved with `SUModelSaveToFileWithVersion` SU2021, the versionless format; the header still says {27.0.264}).
- **Ctrl+V** prefers the own copy (`solids.paste`: new ids, moved right by the group's width + 80 mm while the spot is taken), else the SketchUp paste as before.
- Mac: same writer behind cfg(macos), pasteboard type `SKETCHUP_MAC_TYPE` (TODO, guess "Sketchup_Data"); untested.
- Checked: `cargo test -p blownsim skp_copy` (payload read back through the paste reader gives the same faces; Guy's real SketchUp 2022 copy parses: 5 faces). tsc passes. Not yet tried: pasting into SketchUp 2022 by hand.
- Worktree needed an empty `src-tauri/resources/opencourant/` to build.

## Session 63 (helper, branch fast-accuracy) · 2026-12-09 · Fast on solids: closer to Reference, faster inflating

Guy asked: Fast more accurate on solids (pyramid -12 % v Reference) and win back the s61 slowdown; 2D byte-identical.

- **Yield per triangle** (solver.rs `TriYield`, `tri_plasticity`; solids on Fast only): each triangle yields on von Mises from its links' forces and flows along the stress deviator; links take the mean of their triangles' plastic strain. Replaces link-by-link yield at 2/3 strip force, which yields too early when pulled one way or held along an edge. Parallel over triangles (same numbers on any core count).
- **Steel's own bending** for Fast solids (`solid_bending_mesh_factor` 0; the 2D floor 12 made a 0.8 mm solid 24x too stiff).
- **Passes by case** (`solid_stretch_passes` 4 inflate, `solid_vacuum_passes` 16, both growing with the mesh's point count: growth 0.5 inflate, 1 vacuum), so Medium / Final vacuum no longer runs deep (quality helper's finding).
- **Result** (TUNING_LOG session 63): pyramid 12.6 -> 13.1 mm (-9 %, Reference 14.4); box 14.8 -> 14.3 (14.2); vacuum 400 8.4 -> 7.9 (7.8); all 7 points within 9 %, volumes within 1.5 %; stretch readout now near Reference's peak plastic strain. Draft inflate runs faster (pyramid 3.6 -> 1.7 s, box 2.7 -> 2.2), vacuum slower (1.6 -> 2.1 s; Final vacuum about 9 -> 49 s).
- Static and 2D untouched: 2D frames byte-identical (square 300, Fast V2, V3, Static); blown-core tests pass.
- Needs `npm run wasm` after merging.

## Session 62 (helper, branch solids-analysis) · 2026-12-08 · Solids: Volume gain; Split risk fixed for solids

HANDOFF item 4 (spec D23). 2D never had Volume gain or Seam strain views. A Seam strain view was built, then dropped by Guy (removed: view, readouts, AI field).

- **Volume gain**: run volume over the drawn solids' enclosed volume (`solidsVolume`, `volumeGainPct` in model/solids.ts, recorded at Inflate). Open sides count closed flat where drawn, which is also how the solver measures volume (its frame 0 agrees within 1 %). Bottom bar (solids, live runs): "Volume gain +4.5%" after Volume, hides first on narrow windows. MCP get_results: `volume_gain_pct`.
- **Split risk was broken for solids**: it measured each triangle against its flat (x, y) projection, so side panels were flat to nothing (4056 of 6084 triangles on a box) and read zero. Now solids are measured against the run's first frame in 3D (`splitIndex(mesh, span, rest)`; 2D path unchanged, checked equal). Bulge and the Forms tab use the shown run's own first frame.
- **Creases**: worked already (seam hinges are left out of the field). New test `solid_crease_field_leaves_seams_out`. Stretch readout already right (session 61).
- Checked: `node scripts/solid-analysis.mjs` (CLI runs, Fast V2, Draft, steady): box 300 top + front gain 4.5 %; open-bottom box 19.6 %; hex prism vacuum -5.8 %; split risk frame 0 reads 0. tsc passes.

## Session 61 (helper, branch solids-tune) · 2026-12-08 · Solids: Fast and Static set against Reference; Static vacuum

Guy asked: Static to work for solids under pressure and vacuum; Fast's depth, volume and stretch readout on solids in line with Reference (the ground truth), physically based, 2D unchanged.

- **Static vacuum (statics.rs):** the pressure's sign was left out of Static's energy, gradient and stiffness, so vacuum pushed out (+0.03 mm). Now pulls in: vacuum 400 x 400 x 30 at 0.8 mm 8.5 mm / 3.55 L (Reference 7.8 / 3.63), 0 crossings (contact far side as Fast). New test `static_vacuum_dishes_in` (not ignored, 0.5 s).
- **Solids' material (solver/solid.rs, config.rs):** new `Tuning` constants read only by `Sim::from_solid`: real steel stiffness (`solid_strain_at_yield` 215 / 193 000, was the 2D sheet's 0.004, 3.6x softer), links yield at 2/3 of their strip force (`solid_yield_scale`: a triangle lattice pulled both ways otherwise yields at 1.5x the yield tension), seams as plain sheet along the weld (`solid_weld_stiffness` 1, was 4) with a hinge that yields at half the sheet's moment (`solid_seam_yield` 0.5, was 4), and Fast at least 8 link passes per substep (`solid_stretch_passes`: one pass can't hold real stiffness). The slider -> bar mapping was already the same as Reference's and is unchanged.
- **Result** (TUNING_LOG session 61, 7 fixed points, 5 new Reference runs): Fast V3 and Static within 10 % of Reference on depth and volume everywhere except the pyramid on Fast (12.6 v 14.4 mm, -12 %; Static -9 %). Box 300 top + front: Fast 11.9 -> 14.8, Static 9.4 -> 15.0, Reference 14.2; stretch readout 0.28 -> 2.5 % (Reference peak plastic 4 %). Vacuum 400: Fast 11.7 -> 8.4, Reference 7.8. Crossings 0, held points 0. Fast V3 Draft 1.4 to 3.2 s a run (was 0.8 to 1.8).
- **Tests:** `vacuum_box_top` passes (the two-dips check now relative: 1.0 of 2.6 mm); `vacuum_to_depth` asked 8 mm of a 1 mm top that full vacuum dishes 3.4 mm: now 2.5 mm, on Fast and Static. 2D runs byte-identical before / after (square 300, Fast V2, V3, Static).
- **CLI:** `run --solid` takes `--tune` and prints the stretch readout.
- Solids are unreleased: no side-by-side revision. Needs `npm run wasm` after merging.

## Session 60 · 2026-12-08 · Zebra sawtooth on a solid's inflated panel (branch zebra-sawtooth)

Guy saw a slight sawtooth in the zebra view along an inflated panel's edge band where it meets a rigid panel.

- **Cause (mesher, solid.rs):** one row of points ran alongside each edge, then the even lattice. The lattice's rows run along the face's first edge only, so beside the other edges it met the row across a gap that came and went every other lattice row (a zigzag of thin and fat triangles). The band next to a seam bends hardest, and the finisher's Loop subdivision and Taubin smoothing (both average neighbours) slid those uneven points about, so the zigzag came out as teeth in the stripes. Not the solver: a perfect cosine dome put on the same mesh gave the same numbers.
- **Fix:** `EDGE_ROWS = 4` rows of points along every edge and rigid line (rows 1, 3 opposite the gaps between an edge's points, rows 2, 4 opposite the points: equilateral strips), then the lattice; the lattice still fills wherever rows could not go (concave corners, past the end of a rigid line). Same point count. `SolidSpec::mesh_rows(spacing, rows)` for tests. Tried and dropped: relaxing the inside points toward their neighbours (helped the smoothing, hurt the subdivision; no net gain).
- **Measured** (`cargo run --release -p blown-core --example zebra_band -- 400 [pic]`: 400 mm box, top inflating, five rigid, Draft, Fast rev B, steady at frame 29 to 32, about 2 s). Shading normal wiggle along lines 2 to 60 mm in from each top edge, deg RMS about its own trend, band max (within 2 spacings): finished mesh **1.20 -> 0.23** (Draft), **1.48 -> 0.35** (Medium); raw mesh 0.16 -> 0.10. Panel middle unchanged (0.06). Rows 1 / 2 / 3 / 4 / 5 / 6 at Draft: 1.20 / 0.83 / 0.36 / 0.23 / 0.22 / 0.21. Picture strips (left edge, viewer's 14 stripes) showed the teeth before, clean after.
- Tests: blown-core all pass (new `edge_rows_run_straight_and_fill_concave_corners`: L prism with a rigid line ending mid face, closed, volume, longest edge under 2.1 spacings, smallest angle over 20 degrees; box top rows on straight lines); `rigid_panels_stay_flat` (slow) passes.
- Changes solids' runs (new mesh): solids are unreleased, so no side-by-side revision. Needs `npm run wasm` after the fast-forward.
## Session 60 (helper, branch solids-reference) · 2026-12-08 · Reference solver for solids

HANDOFF item 3: the Reference solver (OpenCourant) now runs 3D solids, same UI as 2D (no new controls).

- **How:** the UI sends the solid spec and mesh quality with the usual Reference request (`simStore.ts`, guard `if (solid) reference = false` removed). `blown-ref` meshes the spec again with the same code (`solid::mesh_for`) to get what the shown mesh leaves out (open panels, held points), checks it matches the mesh on screen, and writes `reference::solid_deck`: one closed shell surface, part 1 inflating panels, part 2 rigid / open panels; every held point (rigid and open panels, framed edges, rigid lines) fixed in all six directions; self-contact over everything.
- **Inflate:** water pumped in as 2D (`solid_plan`: 0.15 a^1.5 per inflating panel, time from the biggest panel). Slider -> pressure as Fast for solids (2D curve on the biggest inflating panel).
- **Vacuum:** OpenCourant's water can't pull (its pressure stops at 0, negative inflow and outflow curves both tried), so vacuum is a pressure on the inflating panels from outside, rising to 1 bar over 90 % of the run (`suction_at`); slider 100 = 1 bar, straight, as Fast. Frames show it below zero.
- **Depth:** frames report the bulge / dish depth as Fast does (normal movement of free points), volume over the whole closed surface.
- **CLI:** `blown-cli run --solid spec.json` (Fast / `--steel`, prints depth, volume, held points moved) then `ref-run runs/<that run>` takes it on to Reference; `check` works on both.
- **Inflate panel:** Reference on solids waits for Inflate / Re-run like 2D (no live re-run), shape change clears.

Draft, 0.8 mm unless noted, one run at a time (times can include other helpers' builds):

| Case | Fast V3 depth / volume / time | Static | Reference |
|---|---|---|---|
| Box 300, top + front inflate, p70 | 11.9 mm / 27.88 L / 1.8 s | 9.2 / 27.71 / 2.0 s | 14.3 / 28.17 / 48 s (3x slower pumping: 14.2, same) |
| Vacuum 400x400x30, top + bottom, 1 bar | 11.7 / 3.25 L / 1.4 s | 0.03 / 5.78 (goes the wrong way: older Static issue) | 7.8 / 3.63 / 262 s |
| Same, 0.3 mm (panels meet) | 15.0 / 2.29 / 1.1 s | | 14.9 / 2.35 / 294 s |
| Pyramid 300 base rigid, 250 high, p70 | 9.3 / 8.08 / 1.8 s | 7.7 / 8.02 / 2.1 s | 14.5 / 8.49 / 51 s (stopped at 4.5 bar, target 4.0) |

Crossings 0 on every last frame (Reference vacuum 0.3 mm: 0 on every frame checked). Held points: 0 (Fast, Static), under 0.001 mm (Reference, print rounding). 2D decks byte-identical to before (square, `ref-deck --plan`). Tests: blown-core + blown-ref pass (new `solid_deck_holds_rigid_panels`); ignored solid tests: `vacuum_box_top`, `vacuum_to_depth` fail and `spec_from_file` needs SPEC, all in solver code this branch did not touch.

---

## Session 58 · 2026-12-08 · Flat patterns finished for now: Edit overlaps, Seam corners switch, Show sheets, export options

Guy asked: see what the laser cut really makes when folded, one simple rule for which panel runs over at a seam, check the pieces fit the sheet, and choose what the DXF / SVG carries.

- **Edit overlaps (6ee9f7b .. 24f7cc7, fold.ts):** the real flat folded back to 3D: bends round the inside radius, relief holes, seam cut-backs, weld gaps; steel drawn at least 1.5 mm thick; arrows on the panel that runs over (red on mitres), a shadow on the one under, fixed screen width. Own camera: turns about the point under the pointer, zooms toward the steel and never through it (tilt limit sign fixed: it flipped 180 degrees every frame).
- **Seam corners (62cc4aa, a99f025, d926c5d):** one switch Over / Under / Mitre / Custom. Over: a fold beats a flat (lid), up beats down, then the bigger piece, then the bigger panel. Mitre = square cuts, back edges touching, V outside for the weld. Custom = seams set by hand in Edit overlaps on a draft (Save / Cancel); picking a rule clears them with an Undo notice.
- **Show sheets (ba634dd, 5f88bd9, 96f364f, sheetFit.ts):** each piece on its own sheet outline, turned (0, 90, else best angle to 0.1 degree) and centred; green = fits with the part gap, grey = not, red hatching on what hangs over. Export nesting turns pieces the same way.
- **Exports:** tick boxes Bend lines, Bend notes, Sheets (cut lines always); SVG over 5779 mm a side warns (Illustrator's limit, 159c63f).
- **Fold view fix (16211dd):** clip points snapped; a panel is never dropped when clipping fails (panels showed as holes).
- **Wizard layout (4ef3948 .. 1244d0e):** Drawn size first, then the rows with pictures (picture between label and entry; only those entries shift right), Seam corners, Kerf, Etch rigid lines, Sheet with presets, part gap, copies, Show sheets, tick boxes; pieces list scrolls past about 5. Approved by Guy.
- Checked in Guy's window by eye; the wide automated sweep was left for session 59.

---

## Session 57 · 2026-12-07 · Flat pattern unwrapper; STEP / STL / skp from 3D Draw

Guy asked: cut patterns for the solids (pieces with bends, weld seams, laser-ready DXF), agreed first in `docs/private/3d-inflator/FLAT-PATTERN-2026-12-07.md`.

- **Flat pattern wizard (7f447a5 onward):** Export tab, pick a face, click edges to bend; seams lettered; K-factor bend allowance, outside / inside drawn size, relief circles, weld gap, kerf. model/unfold.ts, state/flat.ts, io/flatDxf.ts (DXF R12 layers CUT / BEND / MARK / SHEET, SVG in mm), ui/FlatWizard.tsx; patterns stored on Solid.patterns and shown under the solid in the tree (pattern opens to its pieces; click a piece to view it).
- **Collect all bends (d0b9559):** least weld length, no self-overlap, fits the sheet where it can; longest edges first, then shuffled tries for 400 ms.
- **Look (many small commits):** shape and flat in the app's warm colours (first face yellow, folds amber dashed, seams red, cut line dark orange); pieces you are not on dulled; the flat floats beside its first face; one endless floor grid for every 3D view (d5410f4).
- **Exports from 3D Draw (7f7e884):** the drawn solids as STEP (a body per solid), STL and native .skp; .skp rim streak fix (27b14ca).
- Checked: 3D autosave already per window (nothing to fix).

---

## Session 56 · 2026-12-06/07 · 1.3.0, then Simflate 2.0: 3D drawings (solids) and vacuum

Guy asked: release 1.3.0 (draw-in correction), then draw closed boxes in 3D and inflate them (and vacuum), designed with him first (`docs/private/3d-inflator/SOLIDS-AND-VACUUM-2026-12-06.md`).

- **1.3.0 (1aad32e):** last release before solids. Branch `solids-2.0` after it.
- **Solids board (d37aa51 onward):** box, prism, pyramid (point or top), polyhedron, extrude; shape tools like 2D (drag, or click and type); tree and type switch shared with 2D; panels Inflates / Rigid / Open, edges Welded / Rigid, rigid and construction lines with SketchUp-style snapping; move and turn handles from Scenes; SketchUp paste (Ctrl+V) and import, gaps closed with Open panels.
- **Solver (worktree, merged 73ea469):** box mesher, Sim::from_solid, vacuum 100 = 1 bar; mesher rows along edges and rigid lines and finisher creases (no steps or jagged lips); open panels left out of the final form with the steel's thickness round the hole; collisions for solids in Fast V3 and Static (far parts keep the side they were drawn on, b6325a8). Test: rigid panels stay flat.
- **SketchUp export (f96d518, 7d080b0):** native .skp from Forms and Scenes (Windows; SketchUp SDK).
- Checked: vacuum 400 x 400 x 30 Draft, Fast + collisions 0 crossings in 24 s, Static 0 in 35 s.

---

## Session 54 · 2026-12-02/03 · 1.2.1: ChatGPT connects; "last connected" per app

Guy asked: ChatGPT desktop would not connect to Simflate ("an average user won't know how"); make it easy, show whether each app really connected, a Word guide for 1.2.0 users, then 1.2.1 for Windows and Mac.

- **Cause:** ChatGPT had no Simflate entry in its MCP settings (Codex's `~/.codex/config.toml`, shared by the ChatGPT desktop app); it tried the port from its sandbox and Windows refused (10013).
- **Built (c6149b8):** Settings → AI connection has a **ChatGPT for desktop** row: Connect replaces only our `[mcp_servers.simflate]` table (stdio, tool_timeout_sec 900) with a `.toml.before-simflate` backup (src-tauri/src/aiapps.rs, test `chatgpt_toml_replaces_only_our_table`). Each row now says "Connected · last 5 min ago" or "Set up · restart X to connect", from MCP initialize hellos (useAiSeen in ui/src/mcp/hooks.ts, localStorage `simflate.aiSeen`; others under "Other AI apps"). Stdio bridge error now points to Settings, not About.
- **Guide for 1.2.0 users:** `Connect Simflate to ChatGPT or Claude.docx` (in the 1.2 and 1.2.1 installer folders): 4 paste-once commands (Windows / Mac × ChatGPT / Claude), each in a blue box. Windows ones and Mac ChatGPT run on fake profiles; Mac Claude (osascript JavaScript) not yet run on a Mac.
- **1.2.1 (21d123f):** Windows installer built locally and installed here; ChatGPT connected to it (Guy). Mac: public copy published, run 47184569254 (first try cancelled: no GitHub Mac runner; re-run OK). `D:\Gaia\Projects\Stephen Newby\Simflate 1.2.1 installers\` holds exe, universal dmg and the guide. Mac not tested: SSH to the test Mac timed out all session.
- **Install trouble:** the installer was killed when started from a tool call that Guy stopped, and `blownsim.exe` stayed locked (no process held it; likely Norton). Fix used: rename it to `blownsim-old.exe` (admin), then Retry. Delete it after a restart. The installer asks "uninstall first?" before the admin prompt: fix next release.

---

## Session 53 · 2026-11-30 · Release 1.2.0 (Windows and Mac), tested on both

Guy asked for the release to Steve: test session 52's fixes, old files, save / reopen, the Windows installer, then the Mac over SSH; later "include scene tests, that is the newest big chunk".

- **Tested (dev, AI windows):** session 52's five fixes all work; a 26 Oct .simflate opens (drawing, forms, settings); a project with scenes, finishes, STEP, made CAD, label, imported HDRI environment and camera saves and reopens whole.
- **Installers:** `D:\Gaia\Projects\Stephen Newby\Simflate 1.2 installers\` holds `Simflate_1.2.0_x64-setup.exe` and `Simflate_1.2.0_universal.dmg` (public copy f466892 / 17d0d3c built on GitHub, run 46466177680). 1.1 installers untouched.
- **Checked on the installed builds:** scripts/mcp-validate.py --steel 19/19 on Windows, 18/19 on the Mac (whole-window picture is Windows-only); a full scene test (groups with mirror / brushed / gold PVD, box with Corten, cylinder with an AI material, STEP, engraved label, imported HDRI environment, two cameras, depth of field, render batch, all 7 scene exports, Web 3D preview, animation GLB, copy to a second scene, save / reopen with equal counts) passes on both; Guy checked the Mac menu bar, Save changes? box and title bar by hand: all working. Steel on the M-series Air ~2x faster than this PC.
- **Fixed:**
  - AI windows in the installer build opened with the main window's drawing and file path and read its autosave (the bundler ran the state chunk before windowScope): main.tsx now sets up windowScope and then imports boot.tsx (e417b90).
  - Library photo materials (Corten etc.) vanished from full-quality pictures: the per-item reflection copy used MeshPhysicalMaterial.copy, which resets defines (TRI_TEX lost, shader failed); copies keep defines, app and Web 3D preview (17d0d3c).
  - Move / turn handles showed in a picture when an item was picked during it (attach shows them): kept hidden while picturing (17d0d3c).
  - import_model / make_model checked the material after adding the model (06bf9b3); annotations on the window tools (f466892); 84 em dashes out of on-screen text (9318663); mcp-validate used solver Rev A (removed in s43) (a9c4b49).
- **Known, not fixed (for Guy):** an AI connection drop closes the AI window and calls fall back to main silently; starting Simflate while another copy holds the WebView folder crashes ("resource in use") instead of stepping aside; with depth of field on the floor turns dark navy and the blur is faint (both systems).
- **Learned:** the Claude desktop app starts a windowless installed Simflate that holds the files (installer can't replace it) and the port; over SSH the Mac's /Applications can't be changed (App Management), so Guy installs the dmg by hand (memory: simflate-mac-ssh).

---

## Session 52 · 2026-11-30 (began 11-29) · Fresh-AI test of the AI connection, fixes, make_model, inflate_queue, tool-list notices

Guy asked for the newcomer test from the handoff, then "all your recommendations", then everything pending for the AI connection, and finally a release to Steve (next session).

- **Newcomer test** (docs/MCP_TEST_LOG.md, session 52): a helper Claude with no Simflate knowledge built a wall piece (five PVD leaves on a brushed plate, plaza HDRI, camera, 2k render, Rhino export). Run 1: 43 calls, ~36k reply characters, 3 screenshots to understand. After the fixes, run 2: 24 calls, ~13k, none. 0 errors and no dev_eval in both.
- **Fixes from run 1** (c80bf46): heightMm alone sets inflateBy height, height_note when the pressure tops out; flat-stroke advice names the real cause (a stiff sheet over small chambers, e.g. a 110 mm leaf with a midrib at 1 mm) once per reply; get_scene lists by kind ("hdris" …); add_shape shapes list; folder exports named after the scene (no date stamp); wall recipe in guide scenes; lists / objects sent as JSON text are read.
- **make_model** (new tool, ui/src/mcp/makeModel.ts): box, cylinder, sphere, extrude, revolve as OBJ with UVs (1 square = 1 m) and normals, placed like import_model, parameters kept as the recipe. CAD models without UVs now get box UVs on load (state/models.ts boxUvs), so brushed shows on them.
- **inflate_queue** (cf48fbc): drawings inflated one after another in an AI window, each saved as a form and (out_folder) a .simform; import_sim_file folder / paths brings them in with one call; refused in the main window. Found and fixed on the way: the Inflate panel's delayed re-run (250 ms after a settings change) ignored the hold and raced the queue's run (stuck at frame 2). Tested: 3 jobs on Fast V2 Draft in 41 s.
- **Helpers in parallel (Guy allowed several):** item_bounds for groups and names (me); text labels (93fa280); one undo step per AI call (2c429b4); export_animation of a saved form refused with how to do it (saved forms keep one frame; 391467c); Rust in worktree s52-rust, merged a7ab68c: GET /mcp event stream + notifications/tools/list_changed after a page reload whose tool list changed, window tools' replies compact.
- **UI:** Form material dialog wide enough for its four buttons (492175a); PVD colour variation default 0.8 (was 1; ef9cedf).
- Not tested yet (dev app was down: an installed Simflate held port 47830): group bounds, text labels, undo per call, the animation message, list_changed. First thing next session.
- Learned: the VS Code extension has no /mcp reconnect (Reload Window refreshes the tool list); small pieces stay flat on a 1 mm sheet (use 0.5 / 0.3); a covered-window run and queue runs work; Guy wants tests on Fast V2 without collisions, few tokens.

---

## Session 48 · 2026-11-28/29 · Solvers panel, File menu and save order, Simflate file import / export, scene copy and merge, AI file tools

Commits 2dc6e76 … ded000a (local, not pushed). Summary in HANDOFF "Session 48: what was done". Key points: Balanced V2 + collisions freeze (weld-wedge triangles left out of `static_first_crossing`, knot strip 2 crossings); solver times measured one at a time on the 300 mm square for every Mesh setting incl. X fine; native Save / Don't Save / Cancel before New, Open, Exit (Tauri's window.confirm returns at once); import window for .simflate (exact copies greyed out, renamed forms come in as "(2)", scenes reuse forms already here); MCP end-to-end file test passed, `scene_add_items` empty-item bug fixed.

## Session 47 (later) · 2026-11-28 · Shadows reworked: the studio's light shadowed by every item

**Guy asked for:** too many shadow controls (4 sliders, 3 switches); shadows should be as in the real world and dialled in; the Ship Atrium floors must read as separate floors (light and shade between them); research a clean method; test renders.

**Researched:** a path tracer (three-gpu-pathtracer, as KeyShot) would be the full answer but draws only three's standard materials, so Simflate's own finishes (TIG welds, beetle, patinas, weathering) would be lost. Screen-space AO only sees what's on screen and a short reach (why floors 3.5 m apart never separated). Chosen: environment-light shadowing from many shadow maps (world space, view-independent), applied as a share of the light; AO for fine contact only, on the items only (the band across the HDRI ground came from AO worked out on the background dome).

**Built:** `viewer/envShadow.ts` (see HANDOFF); `depthLayers` uses it plus AO; RenderSection: Shadows (switch + amount) and Ambient occlusion (amount); renderStore `shadows`, `shadowAmount`, `aoAmount`; Shadow softness under Ground ungreyed; set_lighting `shadows`, `ambient_occlusion`. Fixes on the way: Render's layer came out white (three's Additive blending scales by alpha: plain One/One sums now); a still frame over a moved camera (`heldCam`); set_camera undone by late scene framing (`camSetFor`). "+ Model" pairs a picked .mtl with its OBJ.

**Then (Guy: smooth navigation, shadows only once fully stopped; stripes where the bottom deck meets the floor):** shadows on the still frame in steps that a touch stops; no view redraws while it's made; shadow maps at each form's light detail level (were full detail through the orthographic light camera: 10× faster); half-size layers read from their own targets; AO pass kept; frame shown as a canvas. Measured on Ship Atrium (AI window, 5 ms timer): stalls from 4 s down to ~0.1–0.2 s. A touch mid still-frame no longer leaves the view at 2–3× sharpness. Stripes: the drawn floor shadow and floor surfaces drawn behind items in depth, floor disc a scene-scaled hair lower; render checked, gone.

**Then:** Fit in the same place in every mode (top bar's right end, F everywhere); still-frame badge with steps and times; scene picks end in "…"; material balls kept between sessions (placeholder: the metal's polished ball); library photo maps with a matte stand-in until decoded off-thread (decks no longer black and shiny while loading); detail levels for mid-size forms (the smooth leaves had none: shadows 1.9 → 0.45 s, longest stall ~0.15 s on Ship Atrium, measured with a 5 ms timer in an AI window).

**AI connection catch-up (Guy's to-do 7):** the 3D screenshot in Scenes / Forms waits (up to 15 s) for the full-quality frame and captures it (the AI only ever saw the quick preview, never the shadows) and says which it got; `quality: quick` for the live view; record stays quick. set_camera `frame` (item ids / names or "all": Fit's centre-and-fit keeping direction and lens; waits up to 20 s for forms to load). view_stats `last_still_frame` (seconds per step) and triangles counted over the whole frame (it read ~2,000: the floor shadow's own passes reset the count). Badge tooltip without the Quality time. Checked in an AI window: frame on "Leaves XL (19)" right after scene_open, full-quality screenshot with its note, view_stats.

**Checked:** renders of the Ship Atrium scene in an AI window, shadows off / on with the panel switch: off, the decks blend into one mass; on, each deck is shaded under the one above, darker to the core. A close-up of the leaves: soft shadows of stem and branches, no streaks. Still view: no visible rings at 96 directions.

---

## Session 47 · 2026-11-28 · Ship Atrium render scene built through the AI connection; Center and fit; shadows and depth; Web preview camera

**Guy asked for:** an AI-workflow test: from the render scene pack (`Finished leaves picked by Guy/Simflate render scene pack Rev AR`: OBJ vine + leaf placement JSON) build a render scene in `Finished leaves picked by Guy Rev B.simflate` with its five HD forms, links per leaf size, and find MCP bugs. Then: floor at the bottom deck, groups (stem, branches, glass flowers with stubs, floors, ceiling), PVD colours per size from the pack (brought closer, current PVD kept on the gold S), a Center and fit button, ambient occlusion / shadows between floors, and the Web 3D preview camera.

**Built (through MCP where possible)**
- Scene "Ship Atrium Bloom Rev AR": vine OBJ at its own coordinates (up z), lifted 2390 mm so Deck 3 floor is z 0; 103 leaves from the JSON matrices (form frame = STEP frame, checked: boxes equal; the zip's DAE agrees within 1 mm / 0.05°), size groups, material links per size; vine parts with AI materials from the .mtl colours, linked; groups Sculpture (Stem, Branches, Glass flowers with stubs), Ship decks (Floors, Ceiling). PVD: S #e8b6a0 (kept), XXXL #d79884, XXL #c16458, L #d76c79, XL #996482 (pack colours 45 % towards it in OKLab).
- `mcp/sceneTools.ts` finishFrom: on an item with a finish only what is given changes (a PVD colour wiped PVD size / place / beetle colours).
- Scenes view: OrbitControls zoomToCursor; Center and fit in the top bar (`CenterFitButton`, `viewStats.fit` / `fitTo`): picked items (groups expanded) or everything shown, direction and lens kept, tight fit on the box corners. First version used precise boxes on 103 HD forms and froze the window: now quick boxes, try/catch.
- Lighting > Shadows and depth (`renderStore` sunShadows / ao / aoAmount / aoReach / roomAo; `Viewport3D` sunShadowLayer, depthLayers, multiplyLayers): layers multiplied over Render and the view's still frame. The sun has no brightness (the HDRI lights everything), so item shadows are a depth pass + the floor's area-shadow material as an override. The live overlay was first drawn at pixel ratio 2 and read from a corner (shifted shadows): fixed.
- Web 3D preview (`share/viewer/main.ts`, rebuilt `npm run viewer`): wheel down zooms out (it was reversed: "out" dived into the piece's middle), zoom in towards a piece only, zoom out straight back, turning point kept within the scene, max polar 175° with the camera held above the floor (under a hanging piece, looking up).

**Checked:** tsc after each change; item_bounds vs JSON for all 103 leaves; link test (one XL recoloured → 19, L untouched, undo); finish fix (pvdSize 1500 / pvdX 0.92 kept); preview tested in Chrome on a copy of Guy's export with the new viewer swapped in (zoom out, spin, zoom on a leaf, under the piece).

**To rework (Guy):** Shadows and depth has too many controls for a physical result (KeyShot-like: shadow softness + AO on/off); AO darkens the HDRI background (band across the back); floors under a ceiling don't separate (needs bounce light or depth haze). MCP bug list: HANDOFF top.

**Lesson:** editing App.tsx / RenderPanel.tsx reloaded Guy's window and lost unsaved scene work (the project came back Untitled); get the file saved before UI edits.

---

## Session 46 · 2026-11-27 · Steve's leaves in one file, weld-on-edge check, form import names, Select other, All to Construction

**Guy asked for:** Steve's leaf files (`Ship Atrium Bloom/Final Leaves Inflated 27.11.26`) opened as flat drawings only and the forms seemed missing: gather one form per leaf, true to Steve (his drawings, settings and the frames he kept, the latest of each pair), into one project plus one .simform each. Then: the false weld warning on Steve's XXL; imports keeping old form names; a way out of messy imports.

**Built**
- Folder `Finished leaves picked by Guy`: project with S (new, inflated with Steve's S settings, 85.5 mm), L 104.4, XL 101.5, XXL 129.1, XXXL 164.5, all five drawings side by side; one .simform per leaf. Steve's files untouched. (The forms were all inside `L Rev A`; each Save As carried the earlier ones.)
- Weld check (`model/pieces.ts`): when the test point of a weld line sits on an outline edge, the line's points clear of every edge vote; a line all along an edge stays a weld of that piece, noted under Tidied. Steve's XXL weld lines are exact copies of parts of the edge (0.0000 mm).
- Form import (`library.addToFile`, `io/simfiles.ts`): a .simform's file name is the form's name (unless it is the name Simflate saved it under); only an exact match counts as already in the file, with a toast; anything else gets a new id; imported scenes point at the new ids.
- Select other (`editor/Editor2D.tsx`): clicking the same spot again steps through stacked lines, "2 of 3 here".
- Weld check when red: tip + All to Construction (one undo step), numbers on one line, problems in their own scrolling box, the same problem on many lines told once with name links. AI tool `all_to_construction`.

**Checked:** tsc; seven scratch weld cases (inside, end to end, outside, on edge, edge then in, edge then out, in a cut-out); imports in Guy's window (same file → "already", renamed copy → new form, again → "already"); Select other A → B → A on two stacked outlines in an AI window; All to Construction there; the compact check on a messy leaf in Guy's window. Not yet: `all_to_construction` via MCP (reconnect), a real .simscene import.

---

## Session 44 · 2026-11-26 · Balanced V3 (collisions), quick collision checks, solver box tier hidden

**Guy asked for:** the handoff's first task, Balanced with collisions: the same results as V2, just better collisions, and the cost is time. Midway: run tests in his dev window, then on the command line; keep run times short (runs stop when steady, several at once); try bolting Fast's collision step on instead; keep both, pick the most validated. Also: the chosen solver's box shows the method only (tier word clipped it).

**Built**
- **Balanced V3** (`solver/statics.rs`, Steel Rev C, "Balanced · Static analysis + collisions V3" in the solver list, marked experimental, Collision limit slider as Fast V3). The collisions live inside Balanced's Newton solve; V2's solve is untouched when nothing meets:
  - pairs from Fast V3's search (`contact.rs` SelfContact: far parts past the Collision limit, the other sheet near each spot);
  - a side rule: the other sheet belongs behind a face (top above bottom), a far part in front (faces point out of the piece);
  - line search ends each step just short (80 %) of the first crossing on its way (IPC's filtered line search, Li et al. 2020; `static_first_crossing`, several cores);
  - a smooth push (as the plates' `plate_push`) for pairs closer than the sheet thickness, only for pairs once fully apart or met by a step (`static_arm`); stiffness `static_contact_stiffness` 10 × the mean link;
  - steps on V2's ladder (1, ½, ¼ …) kept within half the search margin; a step shortened for that doesn't use up the frame's 3 Newton steps (up to 8 more), so a frame still reaches V2's balance before the metal sets;
  - only pairs a step can reach are checked in its line search (110 000 pairs stay active when two pieces press together).
- **Tried and dropped** (findings in TUNING_LOG session 44): Fast's collision step bolted on after V2's solve (Balanced moves several mm per frame, so points are far through before it looks: knot 3 557 crossings, O in U tangled); stopping each crossing point on its own (tore the metal on Final); refusing the whole step (froze the solve); arming pairs on a step not taken (tore a hole's weld on Final); conjugate-gradient step correction, cheaper arming, refactor rule judged against the cap (no gain); stopping only points near a crossing (`static_clip_rings`, kept as a setting, default 0: no better than the softer push).
- **Quick checks:** `node scripts/collision-check.mjs` (knot strip, O in U, L shape; V2 against V3; runs stop when steady, V2 and V3 side by side; about 3 to 5 min; `--final` adds the knot's first 60 Final frames). Cases in `scripts/collision-cases/`. `blown-cli run --steady PCT --max-frames N`; `blown-cli check mesh.obj` counts crossings in a mesh exported from the app.
- **Dev build:** `blown-core` built without incremental compilation in dev (`Cargo.toml`): the LNK2019 "anon." link error after solver edits. It came back once anyway in the app's own crate; `cargo clean -p blownsim` fixed it (8.4 GB, rebuild under a minute).
- **Solver box:** the tier word only in the list, not in the chosen box (`styles.css`).

**Checked** (Draft unless said; runs stop when steady)

| Case | V2 | V3 |
|---|---|---|
| Knot strip (t 0.25, plates 70, 388 mm target) | 433 crossings, 56.8 mm, 0.953 L | 0 crossings, 55.6 mm, 0.941 L |
| O in a U's mouth (Medium) | 340 to 514 crossings, 740 points inside, 10 mm deep | 0 crossings, 24.4 mm, 0.504 L (the pieces press instead of passing through) |
| L shape, nothing touches | 2.579 L, 117.2 mm | 2.579 L, 117.4 mm |
| Knot, Final, first 60 frames | 634 crossings, 40.4 mm, 0.44 s a frame | 0 crossings, 20.9 mm, about 2.5 s a frame |

blown-core 50 tests pass, 2 new: V3 = V2 on a square at rest (within 1 mm, volume within 0.5 %), two squares pressing don't pass through.

**Open:** Final. Full knot run: V2 1 639 crossings, rests at frame 213 (56.0 mm, 0.97 L, 111 s); V3 1 crossing but stops at frame 117 at 30.2 mm, 0.63 L, not at rest (force left 0.11 against V2's 0.0013), 229 s. So V3 is for Draft and Medium for now (the solver list and the AI text say so); V3 refactors about 6× as often as V2 on Final, the next lever. The star of wrinkles on the knot strip (Guy's picture) is in V2 too: an older Balanced matter; the smoother turned such spots into spaghetti on a form yesterday (a clue to follow).

---

## Session 43 · 2026-11-26 · Collision knot fixed (Fast V3), crossing checker, CAD part handles, solver names

**Guy asked for:** the first tasks from the handoff: the collision knot (Fast Collision Detection, limit 30, Final, height 388, t 0.25, plates 70), the CAD part handles at the assembly's corner, and trying the AI tools (moved to later). Then clearer solver names: tier, method, one list in order with columns, V2 / V3 versions, no em dashes. Runs one at a time; his window may be disturbed if it helps.

**Built**
- **Crossing checker** (`contact::self_crossings`, `blown-cli check <run> [frame | all] [--every N]`): triangle pairs passing through each other (no shared corner), with sheet (top / bottom) and distance on the drawing, grouped by place. Works with holes and plates (the old scratch `selfpen.mjs` couldn't). Test: `crossing_triangles_found_touching_ones_not`.
- **Knot cause:** the top and bottom sheets of the same spot count as the same place on the drawing, so Fast V3 never checked them against each other. In the 35 mm strip by the left hole the top sheet went through the bottom one (first at the corners, ~frame 50), then everything tangled (83,000 crossing pairs by frame 267).
- **Fix (Fast V3, `contact.rs` SelfContact):** class 3 "the other sheet" within `contact_other_rings` (2 mean edges, tuning; 0 = off) along the drawing, even at the point's own spot; every watched pair is checked along each point's path through the step (Bridson et al. 2002 point-face test: side of the face's plane at the start and end of the step, the crossing point inside the triangle as it was then); a crossing goes back to the side it came from (gap off, uncapped). The other sheet acts only through crossings (near welds the sheets rightly come closer than a thickness). Plane sides first per pair, nearest-point work only where a crossing is possible: the start is back to the old speed (150 frames in the first minute; 28 before this).
- **CAD part handles** (`Viewport3D.tsx`): a picked CAD part or group gets its handles on a pivot at the middle of its bounds, turned as it is; the item follows the pivot (drag and G / R / S). Forms unchanged.
- **Dev build:** `blown-core` at opt-level 3 in dev (`Cargo.toml`): Final in Guy's window went from 0.12 to about 2.5 frames/s.
- **Solver names** (`SolverPicker.tsx`, `presets.ts`): custom list, columns Tier | Method | Version: Instant · Procedural geometry; Fast · Game engine V2; Fast · Game engine + collisions V3 (default for new drawings); Balanced · Static analysis V2; Real world · Crash simulation; Real world · Symmetric geometry. Fast V1 and Balanced V1 / V3 removed (open as V2). No grey line under the list (the info bubble has it); no em dashes in the bubble. AI tools and the file overview use the same names.

**Checked**
- `cargo test --release -p blown-core`: 48 pass (plain square: V3 = V2 byte for byte). `tsc` clean.
- Knot settings outside the app: no runaway (600 frames, steady about 600 small crossing pairs, against 83,000 and growing); in Guy's window Final settles at about frame 190 with no knot visible. Without the other-sheet check the knot returns (3.6 M pairs by frame 155).
- **Open:** some crossings remain (a few up to about 3.9 mm deep, many under 0.05 mm); edge-edge crossings aren't checked yet (the other half of Bridson's method). Crossings within the Collision limit on one sheet are allowed by design.

---

## Session 42 — 2026-11-25 · HDRI room size + shadows, AI materials, material linking, CAD assemblies as groups, Fast Rev C self-contact

**Guy asked for:** his answers on HDRI room size (per-HDRI, yes) and label bevels (keep); rebuild the solver for Rev C; shadows that follow HDRIs; no gold flash in web previews while spinning; commit the piece-moving work with AI coordinates; finish AI material tools (any MCP makes materials from scratch); the U clipping itself (not pieces touching: "two separate pieces can never touch from a flat drawing"); weathering in hollows (then: must look completely even; dropped); KeyShot-style material linking with KeyShot's words, right-click in tree and view; per-part materials in CAD; then CAD assemblies as groups (double-click to enter, move and dress at each level; "Split into parts" renamed Ungroup).

**Built (all pushed)**
- HDRI background room size: per-HDRI wall distance (`studio.ts` ROOM, `skyRoom`), camera height field, "Room size" row under Background → HDRI (saved per environment, reset on HDRI change), set_lighting background_room, Web 3D preview too. Label bevels committed as mocked.
- HDRI shadows (`viewer/hdriLight.ts`): the photo's main light found once per HDRI (128×64 grid, brightest cell, cluster within 35° ≥ 20 % of peak): direction, size (radius) and share of light; shadow direction / softness / darkness follow (`keyLight`, `placeSun`, SHADOW_OPACITY × (0.45 + 0.75·share)). Checked: camera aimed at the found light shows the sun dead centre.
- Web 3D preview: the plain-finish-while-moving swap removed (PVD / iridescent / tread plate flashed gold); only sharpness steps down.
- Pieces inside a form: the parallel session's move work committed; `item_bounds` reports pieces where they are now, numbered from 1, item box = union of pieces.
- AI material tools (`state/aiMaterials.ts`, sceneTools material_create / material_edit): settings, blotch layer, maps from files / data URLs / SVG text (shrunk, JPEG), weld_as, apply_to; "AI made" category; saved in projects and .simscene; Web 3D preview packs them (`libExtra`); edit stamp invalidates caches (`matStamp`). Needs /mcp reconnect.
- Material linking (`ui/MaterialMenu.tsx`, scenes copyLook / pasteLook / linkTogether / unlink / pickLinked / pickSameLook): right-click in tree or view (right-drag still pans): Copy material, Paste linked material, Paste unlinked material, Link materials, Unlink material, Select all with linked / same material, Ungroup (models). `matLink` on items and pieces; a change spreads to the link. AI: scene_update_items material_link, material_group (find / select / link by material).
- CAD assemblies as groups (`modelAssembly`, `modelPartBody` in models.ts; scenes.splitModel, autoSplit): a model of several parts comes in as the file's groups and parts (items: kind model + modelPart), same place as the whole model (checked to 0.5 mm). Click picks the whole group at the level being worked in, double-click goes in a level, empty click steps out (all groups, `levelTarget`); a group's material dresses everything inside (`leavesOf`). Older whole models: right-click Ungroup. AI: scene_add_items split:false keeps one item. Before that, per-part materials on whole models (parts as pieces, names from the file) — still works for unsplit models.
- Fast Rev C self-contact (helper; `contact.rs` SelfContact): only parts ≥ 30 mm apart on the drawing are checked; soft push within one thickness; re-search only after 4 mm of movement (from OpenRadioss type 7: gap = thickness, penalty, neighbour exclusion, initial penetration off, displacement-triggered sort). U at P100: 6 points through → 0, settles at 517, ~18 % faster; non-touching shapes byte-identical. Steel unchanged.
- Weathering in hollows: detection worked (debug render) but Guy wants weathering even everywhere: code removed (backup patch in Claude's scratchpad).

**Checked:** typecheck each step; off-screen Edge test copy (port 1499) scripts: AI materials (made / edited / preview), linking (15 checks), CAD parts and assembly (split place, click levels, group material, move); blown-core 47 tests.

**Open at compact:** Rev C round 2 with the helper (distance along the sheet instead of 30 mm straight line; crease classes with `contact_crease_rings` depth; movement check every sub-step; push always outward; tests on U 10 / 20 / 90 mm mouths, S, C, wrinkled piece). Labels (drag to move, library material as label finish) offered next. Dev window: the installed Simflate started by Claude for desktop as its MCP server (windowless blownsim.exe from Program Files) blocked the dev window from opening; killed by hand, `cargo clean -p blownsim` fixed a broken incremental build.


**Later in session 42 (2026-11-26):**
- Labels as parts (Guy): each label a row under its item in the tree (or double-click it in the view); picked, the Materials panel dresses it with any library material in the artwork's shape (Finish → Material; "Label · name" bar, Back to part). The move arrows slide it over the surface (its own X / Y), the ring turns it, dragging the label slides it; an amber frame follows the mapping (flat, round the cylinder axis, round a sphere). Web 3D preview packs material labels.
- Depth of field (Studio → Camera): on / off, Focus (auto = the point the view turns about, a distance, or the target button then click a part), Aperture (f-stop); saved with each camera. Drawn as a real lens: lens samples aimed at one focus plane, averaged on the GPU in full precision before tone mapping (an 8-bit average stalled and left rings); samples follow the biggest blur (view up to 128, Render up to 1200), sub-pixel jitter instead of 3× supersampling. Full-quality view and Render.
- AI (MCP): `label` tool (add from a path / data URL / SVG at a side or along a ray, update size / turn / mapping / finish / colour / material / place, remove; get_scene lists labels); set_camera `depth_of_field` {on, f_stop, focus_mm | auto, focus_on}; cameras report it.
- Checked: scratchpad tests label.mjs (9) and dof.mjs (AI label add / dress / move, DOF on, view and Render blurred, smooth).

---

## Session 41 — 2026-11-25 · Black peg fixed, library welds, solver Rev C (pieces touch), AI connection smoothing, Web 3D preview fast and email-safe

**Guy asked for:** (1) Web 3D preview on iPhone; (2) black peg / strings with "Pieces reflect each other"; (3) HDRI ground-projection artefacts; (4) AI-made model recipes kept with the model; (5) preview lower resolution only while dragging. During the session: library materials must keep the weld shape (and the weld switch belongs to the piece); stop the U and O clipping without slowing the solvers; AI to know a whole word inflates in one run and to judge mesh fineness (a B's strokes matter, a star's tips don't); fix the AI's session-40 friction; preview size estimate (18.3 MB estimated, 8.9 saved); Gmail called the preview a virus; make the preview open fast and turn smoothly; one helper at a time after two computer crashes.

**Built (all pushed)**
- Render: NaN pixels from the weld shading were spread by the reflection blur (PMREM) → black peg / strings. Guard in `opaque_fragment` (materials.ts top).
- Scenes: library materials on forms use the Simflate weld shader (`libWeld`, `setLibWeld`): metals / patinas dirty TIG when Welds on, other categories the bead shape; `ItemMaterial.welds`; the switch is kept across material changes; Welds row in the library settings. Simflate materials unchanged.
- Solver Rev C (pieces touch; `contact.rs`, CLI `--rev 2`): O in a U's mouth, Fast: 422 points inside / 10.9 mm → none, settles, ~+15 %; nothing extra when pieces don't meet. Steel Rev C over-stretches where squeezed (open); self-contact not handled. TUNING_LOG has it. App needs `npm run wasm` to see Rev C.
- AI connection: model recipes (`model_recipe`, `import_model recipe`); model files as text, `model_edit` remake in place, `model_export`; welds in scene tools; `item_bounds` (room boxes for items / pieces, point conversion); whole word in one run (instructions); `meshJudge.ts`: check_drawing mesh_check (8 triangles across strokes; tips ignored), get_results narrow_strokes.
- KeyShot bake: weathering baked in (the viewer's own code, shared from materials.ts).
- Web 3D preview: lower resolution only while dragging and slow; phones fit the scene; plain script instead of a gzip/blob-URL loader (Gmail "virus": HTML-smuggling pattern); size estimate recalibrated (6 % of floats); one shader set (room map same size as the piece reflection maps) compiled in one parallel batch incl. reflection-view versions; 50k detail level + preview density 0.035; plain finish while moving as a last resort; loading progress bar; opening marks in the console. Guy's Scene 1: cold opening 11–28 s → 4.1 s, saved view 15–21 → 8.5 ms, drag median 6 ms / worst 12 ms, 8.9 → 7.5 MB.

**Checked by measurement / pictures:** off-screen Edge (Iris Xe) and Playwright WebKit (iPhone 15): preview works in WebKit; iPhone Quick Look runs no JavaScript (research + Guy's phone test kit). Pictures in `Simflate pending test\` (Phone test, HDRI floor, Labels).

**Not finished / waiting for Guy:** HDRI room size mock (groundSky `room`, uncommitted), label bevels (labels.ts, uncommitted), weathering in hollows (materials.ts WEATHER_CAVITY, uncommitted), AI material tools (aiMaterials.ts + matLibrary.ts edits, uncommitted, helper hit the usage limit), the parallel session's piece-moving work (uncommitted). See HANDOFF.

---

## Session 40 — 2026-11-24/25 · 24 HDRIs, HDRI background fixed (ground projection), Web 3D preview, Studio tab never scrolls

**Guy asked for:** HDRIs for indoor daylight (museum / gallery), city street by day and city at night; a one-button share of a form or scene as one file a client opens in a browser and turns round; test session 39's unchecked items via the AI connection; then Studio-panel fixes and the Full Blown balloon bouquet.

**Built**
- **24 new HDRIs** (Poly Haven CC0, 2K) in three new groups: Galleries (8), City (7), City at night (9). `ui/public/studio/` is now 238 MB (Guy: ship all).
- **HDRI background fixed:** it was drawn from the pre-blurred lighting map (grey mush); now a sharp 512 cube of the same turned / tinted room on a **ground-projected dome** (`viewer/groundSky.ts`, KeyShot-style): the photo's floor lies under the pieces and shadows sit on it. Blur = mip level. The floor disc hides (shadows only) on an HDRI background. The dome draws with depthTest off (it covered pieces in big scenes).
- **Studio tab:** camera composition grid removed; Lighting row = arrows + picker + square Import; camera and environment lists scroll in their own boxes, each with a grip; the one sized last keeps its height, the other gives way to one row and no further (also on open and resize); the tab never scrolls; tighter gaps. Colour picker pops beside its column.
- **Web 3D preview** (Export tab of Scenes and of Forms): one button, details underneath, "Save web preview..." writes `<name> – Web 3D preview.html`. The page carries geometry (16-bit, meshopt v1, gzip, base64), material recipes rebuilt with Simflate's own material / studio / label code, the HDRI packed as colour JPEG + brightness PNG (~1 MB instead of 6.5), library textures used, the floor shadow baked from above, detail levels made at export, the viewer script gzipped. Viewer (`share/viewer/main.ts`, `npm run viewer` -> committed `share/dist/viewer.js`): zoom to cursor, double-click to turn round a spot, zoom in / out / bring-everything-back buttons, camera above the floor; pieces reflect each other (up to 30 pieces); copies of a form in one finish instanced (over 30). Forms tab: stock studio light on black.
- **Performance study** (Iris Xe, 150 %): the jitter came from 630k-triangle forms (4 s freeze opening, 100-450 ms hitches while the viewer built detail levels); fixed by simplifying to 120k and packing levels. Steady frame time is set by the finish shader per pixel (385 pieces: metal ~17 ms vs plain ~8.8 ms; custom code ~4 ms, iridescence ~1 ms, 1x pixels saves ~6 ms), not triangles or draw calls. Sizes: 2 pieces 5.6 MB, 385 pieces 9.2 MB.
- **AI connection:** set_lighting takes HDRI background, background blur, warmth; numbers / true-false sent as text are coerced, nested too.
- **Full Blown bouquet** (scene "Full Blown balloons"): letters pulled into a tight, irregularly tilted bouquet; new shorter strings (generated strings2.obj); old strings item hidden.

**Checked:** typecheck each step; off-screen Edge copies (screenshots, renders, timed draws, drag frame times); the desktop app through AI windows. By eye: twist and warmth in a final Render, background switch and picker, labels.

## Session 39 — 2026-11-24 · Fast smooth meshes; scene copy/paste; Render progress + frames; big-scene reflections; tile-seam fix; materials column, 104-material library, labels, per-piece looks, weather; place panel; Studio tab (cameras, environment)

- **Guy asked:** fix the session 38 open items; Ctrl+V in Scenes jumped to Draw (bug); copy/paste in Scenes (Ctrl+C / V / D, both); a Render progress bar for the whole job; a frames list instead of Render several's ticks; pieces reflecting each other in big scenes (switch on Render); square patches in his 8K render; a materials library for CAD in Scenes, KeyShot-like but simple, settings in one place (no pop-outs except weld styles), Simflate stainless merged into Metals, pick the metal then its finish.
- **First render after a reload timed out:** saved forms' smooth meshes were rebuilt by building a whole run (re-meshing, 2-22 s a form). New `bs_finish_saved` (blown-wasm) finishes the saved mesh directly (`Sim::finish_params_for` in solver.rs); same output to float rounding; 5 forms ~10 s (was 30+). Old path kept as fallback (`library.ts` rebuildOne).
- **Paste:** Ctrl+V pastes drawing shapes only on the Draw board; Edit > Paste follows the tab. **Scenes copy/paste:** Ctrl+C / Ctrl+V / Ctrl+D on picked items (groups with contents; beside the originals, further each paste; another scene: same place). Ctrl+D no longer duplicates Draw lines in Scenes. Not tried with a real keyboard by Claude (no key tool); Guy to try.
- **Render progress** (`ui/RenderProgress.tsx`): one bar for the whole job (lighting, each piece's reflection view, tiles, saving), step in words, time left beside Cancel; render callback now `(done, total, step)`.
- **Frames** (`ui/RenderFrames.tsx`, replaces RenderSeveral): Frame 1 = the view; + Frame adds a ticked copy of the last; tick left, scene / environment / camera stacked, x right; one Render button at the bottom.
- **Pieces reflect each other** switch (Export, on by default; `render_picture pieces_reflect`): <=30 pieces as before (cube views); over 30, screen-space reflections (SSRPass) worked out once for the whole picture as a layer laid over each tile (tight depth range). 385 pieces at 2K on Iris Xe: 2.6 s. Subtle on low flat pieces (tops see sky).
- **Tile seams in Render (Guy's 8K):** contact darkening (GTAO) per tile reached past the 24 px tile margin on close pieces. Now one whole-picture layer (<=3072 px) multiplied over each tile. Seam score 1.51 -> 0.94 (none); 4K 9 s -> 5 s on Iris Xe. Dev-only `window.__renderDebug = {ao, ssr, mirror}` switches.
- **Far-floor shadow line (item 2):** not reproduced in 8 setups; Guy: drop unless seen again.
- **Materials column in Scenes** (`ui/SceneMaterials.tsx`, `viewer/matLibrary.ts`): [search][category] at top; categories Metals, Patina, Paint & coatings, Stone, Architectural, Tiles, Wood, Glass & plastic, AI made (one plain material each so far). Metals = Simflate's finishes on any of 18 metals (`FinishOpts.metal`, materials.ts METALS; missing = stainless; KeyShot bake carries it): metal balls rendered in the picked finish with names, Finish, Colour coat, Pattern drop-down, Weld; settings right under them in a fixed order (one-line Colour square with pop-up picker, coat, brushed grain, pattern; unused greyed). Library materials: `SceneItem.material` (replaces the finish; no weld line), settings at the column's bottom. Analyse not in Scenes. Category follows the picked part.
- **Plans agreed (mock: claude.ai artifact "Simflate materials plan"):** KeyShot-style linking (copy / paste linked / paste unique / make unique; multi-pick with different materials shows the last-picked one); full library (84 incl. image textures, size fine); per-part materials in CAD assemblies; AI-only layered materials (MCP) incl. textures from Steve's photos; labels (decals: an area projected onto a form, any material).
- **Test windows:** Edge test copies run off-screen (`--window-position=-3000,0` + no-throttle flags incl. `--disable-features=CalculateNativeWinOcclusion`); AI windows moved off-screen with a PowerShell SetWindowPos script; port-1499 test server ignores edits (`scripts/vite-isolated.config.mjs`). Dev hooks: `__renderHook`, `__forgetHuman`.
- **Checked:** typecheck after each step; blown-core tests (46) after the Rust change; renders and UI in off-screen copies (screenshots); Iris Xe timings.

- **After the compact (same session):**
  - **Metals column reworked:** each choice's settings open under it (finish, coat, pattern); one line per slider (end words in the tooltip); coats one row; Pattern, Weather and Welds one line each; metals 4 per row. Metals limited to finishes they are made in (cast iron, lead, galvanised …, others greyed). 25 metals (added mill scale, black chrome, platinum, palladium, cobalt chrome, tungsten; dropped pewter, tin, magnesium). Galvanised spangle: two-level Voronoi crystals at real size (a copy of the map per piece size). None swatch = Illustrator's no-colour square everywhere.
  - **Weather slider** (any Simflate metal): slight weathering by metal (copper darkens + faint verdigris, stainless tea staining, steel rust bloom, others dull oxide); shader noise in flat-sheet mm, a little more near welds. Not in hollows yet (the metal shader has no crease data); not in the KeyShot bake.
  - **Library: 104 materials** (`viewer/matLibrary.ts`): photo textures CC0 from ambientCG (74 sets, ~22 MB, `ui/public/materials/`, CREDITS.md), recompressed in Edge (colour 1K, normal / rough / metal 512). Triplanar mapping in the part's own mm (CAD without UVs), anti-repeat blend (TRI_VARY) except tiles / wood / plates, metalness maps for patinas. Categories: Metals (+ sheet & plate in the same grid), Patina 17, Paint 8, Stone 8, Architectural 26 (urban concretes, gravels), Tiles 18, Wood 9, Glass & plastic 13. Rendered balls; settings (tint, matt, scale, rotate) under the balls. Glass: thin-glass blending (see-through, Fresnel edges) instead of three's transmission (milky in tiled Render).
  - **Labels** (`viewer/labels.ts`, `ui/SceneLabels.tsx`): + Label, click the part to place; mappings planar / cylinder (X, Y, Z) / sphere / flat sheet (forms: printed before inflating); finishes print, gloss, foil, colour fill, etched, engraved, embossed (marks from alpha or dark artwork, colour square). Label mesh = the part's triangles it reaches with label coordinates, clipped at its edge. Size, rotate, move (re-click), hide, remove.
  - **Per-piece looks:** a form's pieces in the tree (click) or double-click in the view; materials, welds, weather go to that piece (`SceneItem.pieces`); the view draws pieces separately only when one has its own look (triangle → piece from UVs, per current mesh). **Welds per item** (no longer the global switch in Scenes).
  - **Place panel** laid out: Lies (Flat / Standing / On a wall, current lit), Position (+ Copy / Paste), Rotation, Size, Place (Ground / Snap down / Centre); tips in an info icon, Reset in the title. **Snap down** rests a part on what's under it (rays from its underside). Big scenes keep the panel whole and scroll the tree. Render no longer shows the move handles.
  - **Studio tab** (one scroll): Camera (Free view first; KeyShot-style changed / Save / Revert; lock; lens, twist, standard views, composition grid) and Environment (Lighting with Warmth; Background Studio / HDRI (+ blur) / Clear / Colour with its square on the row; Ground with a Reflections slider, shadow softness and colour).
  - **Checked:** typecheck each step; off-screen Edge copies (screenshots, renders) for the materials, glass, labels, pieces, weather, snap down, place panel, Studio tab. Not checked by eye: twist in a final Render, warmth / HDRI background in a final Render, embossed / colour-fill / cylinder labels.

---

## Session 38 — 2026-11-24 · Render quality (no path tracer); smooth soft shadow; shadow colour; sticky scene tree

- **Guy asked:** better render quality / photoreal, but keep Simflate quick and practical on many machines (Windows and Mac, ordinary GPUs): no path tracer, small wins first. KeyShot leads the look, not its complexity. Also: Lucide tick in Settings → AI apps, fix the grainy soft shadow ("it was not an issue before"), shadow colour + reset, a sticky scene tree, consistent colour rows.
- **Render (Viewport3D):** contact darkening (GTAO pass, radius from the median item size; Render tiles drawn with a 24 px margin so it has no seams); Floor reflections switch (Studio → environment, off by default, saved per environment; mirrored pieces in a half-float target, Fresnel + blur); the floor in the pieces' reflections (a floor disc in the PMREM lighting room, only for White / Black / Colour backgrounds so outdoor HDRIs keep their own ground); pieces reflecting each other for scenes of 2–30 pieces (a cube view per piece at Render, undone after).
- **Soft shadow, real fix:** since Scenes the shadow camera covers the whole scene, so the PCSS blocker search missed small pieces (grain grew with softness). Now the floor shadow is drawn in its own half-size pass (layer 7), blurred twice and laid on the floor in the shadow colour (`softShadow`). Smooth in the view, Render tiles and reflection views. PCSS taps 48 live / 64 Render (192 lost the shadow on the 3070 Ti).
- **Shadow colour:** swatch + reset icon under Shadow softness, saved per environment (black when missing); colour rows in Studio and Render now laid out alike, bigger reset icon, lighter swatch edge so black shows on the dark panel.
- **Scene tree:** only rows on screen are drawn (28 px rows), the list scrolls on its own, sticky path row with "↑ n" above, picked item scrolled into sight. Guy checked it with a real mouse wheel: good.
- **AI:** set_lighting floor_reflections / shadow_colour; sceneReady wait capped at 30 s. Tried end to end on a 20-panel Gherkin (fast-inflated diamond, 5 rings of 4, outdoor HDRI) in an AI window, for Steve; deleted after.
- **Checked:** typecheck; test renders side by side through render_picture in the dev window (RTX 3070 Ti).

---

## Session 37 — 2026-11-23 · Big scenes fast; STEP / IGES; 4K / 8K render

- **Guy asked:** large scenes must stay fast on an ordinary PC (hundreds of AI-placed pillows, the Gherkin); then close out the pending list (STEP import approved, AI tools in the desktop app); photoreal (ray tracing) next; how the AI and a person share the window.
- **Detail levels** (`viewer/detail.ts`): each form gets ~25k / 6k / 1.5k-triangle copies (meshoptimizer, built in the background, one level per frame) as extra index lists over the same vertex buffers. Each placed copy is a `FormLOD` (THREE.LOD) choosing by its height on screen in pixels (about 0.15 triangles per px²). Render and the quick PNG force full detail. Frustum culling on (sphere padded for the weld / thickness). `window.__detail` in dev.
- **Floor shadow cached:** the shadow map redraws only when something changes (dirty, levels ready, idle full-quality frame), not on orbit; once per Render picture instead of per tile.
- **Measured** (browser copy, Intel Iris Xe, 1725×1086, 300×200 smooth form): 200 items 117 → 26 ms a frame orbiting, 500 items 226 → 29 ms; dragging 32 / 37 ms. scene_add_items 385 items: 0.5 s warm (2.7 s the first time four forms were used). Guy: orbit smooth in his dev window ("Orbit test 400", 385 forms). Render in the dev window: 2K 1.5 s, 4K 2.9 s, 8K 18.8 → 13.1 s.
- **Render sizes:** 1K / 2K / 4K / 8K in the Render panel (`RenderSize`); AI render_picture / render_batch up to 8192.
- **AI finishes:** a finish given by the AI copied the Finish panel's coat (every placed form came out gold): now bare steel unless `finish.coat` or `pvd_colour` is given (new `coat` field).
- **STEP / IGES / BREP** (`state/models.ts`): `occt-import-js@0.0.23` (LGPL-2.1, ~11 MB wasm, loaded on the first CAD import; types in `ui/src/occt.d.ts`). Millimetres, Z up, no unit guessing, part tree and CAD colours kept, finer tessellation (0.0005 of the box, 0.25 rad).
- **Checked in Guy's dev window through the AI connection:** CAX-IF as1-oc-214.stp (assembly 200×150×84 mm, 0.9–1.7 s), a 10 mm IGES cube, render_picture (2K–8K), render_batch (2 scenes × 2 environments, 14.8 s at 1K), export_sim_file → import_sim_file (.simscene with two CAD models: "CAD test (2)"). Housekeeping green: type check, 46 Rust tests, wasm, CLI (old October CI failure and runs/ leftovers unchanged).
- **Dev window** had crashed (black; only its vite left): restarted.
- **AI connection, built out (Guy: "the more control the AI has, the faster we test and validate"; the AI either works beside him in his file or opens its own window and drives it fully; the spinning AI circle shows which):**
  - **Own windows** (`mcp.rs` window tools, answered in the shell): window_open / window_list / window_use / window_close; every call goes to the target window, or `window: "ai-1"` on any tool for that call. `emit_to` the window; each window's listener checks the label. AI windows (`ai-N`, URL `?window=ai-N&run=…`) keep their own storage (`windowScope.ts`: localStorage keys and IndexedDB names under `ai~<run>~`, tidied after a day), so they start empty and never touch Guy's autosave or model store. Capabilities allow `ai-*`. Closing main closes the app.
  - **Beside the person** (`hooks.ts` mayChangeView): while Guy has used his window in the last 20 s (trusted mouse / key), tools that would change what he sees (tab, open scene, camera, environment on screen, pictures, record's orbit) are refused with a pointer to window_open; edits to his file still go through. After each call the shell compares the stores; if he changed something since, the next answer says what ("their change stands: re-read").
  - **Seeing and checking** (`devTools.ts`): record (frames while the camera turns or over time → one numbered contact sheet + files), console_log (last 300 messages / errors), view_stats (frame times measured in the window: ms, triangles, draws, GPU, detail levels), dev_eval (development builds only).
  - **AI switch, Guy's design** (`AiBar.tsx`, mocked first): two sizes only; while the AI runs something it opens to a fixed 230 px over the bar (nothing moves) with a short description (the job the AI named with `ai_status`, else the tool), a count that's never cut ("276/552"), a progress line, and where ("AI 1 ·" in the main window); paused shows the job. Every window gets `ai-activity` events from the shell; pause is for all windows (`ai_pause`, `ai_state`); a job goes with its window.
  - **One AI setting** (Guy: three switches were confusing): Settings → "Allow AI control" (no steps: on / off is a normal choice); About shows a status line and an "AI settings…" link. **AI apps** rows: Claude Code and Claude for desktop with Connect (`aiapps.rs`: `claude mcp add -s user`; Claude's settings file merged with a `.before-simflate` backup, bad JSON left alone; unit test), their state, and copy by hand; Other AI apps: the address. Any number connect at once.
  - **inspect** (every build, read only: drawing, settings, app, scene, scenes, studio, models, forms, sim, view, ai; dotted path). dev_eval stays development-only (Guy asked; it can't be made read-only).
  - **Background inflating** (Guy: work in Scenes while the AI inflates): AI runs start directly (`startInflate` in InflatePanel), not by pressing the button; tabs are only shown to the person when they're not using the window (`showMode`); the smooth mesh is made in the background for an AI run (`appHooks.aiRun`). Pause pauses a run the AI started and carrying on restarts it; the AI is told to wait_until_settled. The AI switch shows the run's own progress. Checked: Draw stayed on screen, run paused / resumed / settled. A closed AI window sends calls to main at once.
  - **Developer access** (Guy: so Steve can have an AI troubleshoot): `request_dev_access` (the AI's reason) → a pop-up in Simflate (ticks for see / change / delete project and files, a cross for "change Simflate's program", notes in a second column; Allow / Don't allow); only a real click (`isTrusted`) allows it, until Simflate closes; a red DEV mark beside the AI switch ends it. `dev_eval` listed for every AI, working only after Allow (development builds as before); inspect's description tells AIs it exists, so the person needn't know until asked. Pop-up wording and look iterated with Guy live (two columns, one line each, softer red, ticks).
  - **Undo list** (Edit → Undo…, or right-click / hold the undo arrow; Ctrl+Z still one step; Guy: an AI can make thousands of steps, so two independent columns, yours and the AI's, each newest first, no shared timeline): each undo step stamped with who made it (`state/historyLog.ts`, `historyHooks.ts`; AI = a call running and no person input in the last 400 ms) and named from the change (drawing / scene diffs); yours left, the AI's right, newest first, AI calls folded per job or per burst ("Panels · drawing outlines · 6 steps"). Click a row to go back to before it; if that takes back later steps of yours it lists them and asks. Scenes undo now records the AI's scene changes made while the person is in another tab. Shown to Guy in an AI window (history demo).
  - **Undo list, final form (Guy, after a dialog and a two-column timeline were both wrong):** KeyShot-style flyout off Edit → Undo: two short columns You / AI, one-line menu rows, newest at the top, Ctrl+Z on the newest, ×N for folded AI jobs, no times, no dots, no scroll bar (… and a tooltip); hover strikes through what goes; click to go back. Clicking Undo itself = one step.
  - **Guy checked by hand:** Shift 15° steps work.
  - **Developer copy for Steve** (code changes in a side-by-side copy built from source, restore = delete it, fixes sent back to Guy): discussed, not built; Guy's original idea of changing the installed copy in place was advised against (admin, can't rebuild in place, updates wipe it).
  - **Checked in the dev window:** AI window opens in ~0.5 s, empty; draw + inflate there with main untouched; record of a hexagon (8 frames, 4.5 s); view_stats showed the app runs on the RTX 3070 Ti (Edge test copies used the Iris Xe); restart keeps scenes. mcp Rust tests pass. Not testable from here: the refusal while Guy is using his window (needs a real mouse / key).

---

## Session 36 (part 2) — 2026-11-22 · CAD models in scenes; AI tools for Scenes

- **Guy asked:** connect everything built to the AI connection for the Rev H feature 8 flow; think of edge cases; scenes should import any CAD model for people too, as KeyShot.
- **Built:** CAD models (`state/models.ts`, + Model): 12 formats via three.js loaders, kept as original files, one read copy shared by all items, units / up per format with a sanity check and "Read as" to change, file lights / cameras dropped, old shading made studio-lit, a Simflate finish optional (mount materials, Rev H 12). STEP / IGES / SKP / 3DM give a plain message (STEP waits for `occt-import-js`, install needs Guy's OK).
- **AI tools** (`mcp/sceneTools.ts`): scenes, bulk items with refs (up to 5000), update / remove / group, import_model, model_edit, set_lighting, environment, set_camera (fit, lens), camera, render_picture (≤ 4096 px), render_batch, scene_undo, import / export .simform / .simscene. Edge cases: unknown names list what exists; parents must exist or be earlier refs; Recent forms join the file; forms / models waited for before a picture; batch capped at 200 pictures; transparent needs PNG; the view put back after a batch.
- **Speed:** materials shared per form + finish and built once (200 items took 30 s+ before). Drawing hundreds of full-detail forms is still too heavy: detail levels are next (see HANDOFF).
- **Checked (browser copy):** STL plinth, GLB stem (metres, Y up → 2 m upright), STEP message, finish on a model, re-framing; 201-item vine by AI tools in one call. Type check clean; Rust builds.

---

## Session 36 — 2026-11-21 · Scenes: environments, cameras, Render several, groups, undo; Draft → Draw

- **Guy asked:** + Scene / Browse this computer / Import scene, the open scene in blue; simpler handles (no size handles, no yellow ring), Shift for 15° steps, "Snap to ground"; groups the KeyShot way; day / night lighting of the same shot without copying scenes; Ctrl+Z for everything in Scenes; "Draw" instead of "Draft".
- **Built:** `.simform` import (+ Form → Browse this computer), `.simscene` export (scene rows, overview) and import (`io/simfiles.ts`; forms note where they came from, `cameFrom`). Handles: arrows + rings only, size in the panel. A form added into a group stands on the floor. XYZ boxes fit.
- **Environments and Cameras** (`state/studio.ts`): file-wide lists shared by every scene (scenes = KeyShot model sets). Studio tab in KeyShot order: Cameras, camera settings (Lens mm), Environments, environment settings (HDRI, lights, background, floor + shadow softness at the bottom). Editing the settings updates the picked environment; moving the view drops the camera pick ("Free view"); a picked camera holds across scenes. View label Scene · Environment · Camera (dropdowns). Saved in the .simflate (`studio`), autosaved, carried by .simscene. "Studio" picker relabelled **HDRI** (the tab is Studio).
- **Render several** (`ui/RenderSeveral.tsx`): tick scenes × environments × cameras; all pictures saved together, named Scene - Environment - Camera.
- **Groups:** Ctrl / Shift-click picks several (tree or view) → Group (Ctrl+G); Ungroup (Ctrl+Shift+G); + Group button gone; a group that loses its last item goes.
- **Undo / redo in Scenes** (`state/sceneHistory.ts`): placing, materials, groups, scenes, lighting, environments, cameras; a drag / slider is one step; view moves aren't steps.
- **Imported HDRIs packed** into .simflate / .simscene when used, unpacked on open.
- **Draft → Draw** (top bar, overview, help texts, AI tool texts; icon: spline with anchor pointer).
- **Checked in a browser copy:** import scene, cameras, environments switching (angle / floor come back), Free view, Render several (2 pictures, right names, view restored), group / ungroup / empty group gone, undo / redo of a move and a slider, HDRI pack round trip (same bytes). Type check clean.

---

## Session 35 — 2026-11-21 · File / forms / scenes model; Scenes mode; File overview

- **Guy asked:** think the whole file / form / scene / render structure through before building (numbered options, short), then build it, KeyShot as the lead. Rewind point before the change: git tag `backup/before-scenes-2026-11-21` (pushed).
- **Agreed model** (full record: `docs/private/BUILD_REQUIREMENTS.md` F8 "File, forms and scenes model"): a **form** can go back to Draft; a **scene** is made of forms; the workbench (Draft + Inflate) is the only live thing. File types `.simflate` (project: drawing, inflation, forms, scenes), `.simform` (one form), `.simscene` (one scene + copies of its forms). Imports are copies with a "came from" note; **no updates between files** (KeyShot-like, Guy picked option 2). Library = any folder.
- **Built: each mode keeps its own material.** One shared finish used to leak (browsing a gold form turned Inflate gold; changes on a form were silently lost). Now Forms and Scenes put the workbench finish aside (`benchFinish`) and bring it back; project file + autosave always keep the workbench finish. Leaving a form with a changed material asks **Update form / Save as new form / Don't apply / Cancel** (`state/formFinish.ts`, `ui/FormFinishDialog.tsx`). Analysis looks (Zebra…) don't count. Restore brings the form's material to Inflate.
- **Built: File overview** (click the project name; `ui/FileOverview.tsx`): Drawing → Inflation → Forms → Scenes left to right with Inflate / Save form / Add to scene arrows, the Restore line back from Forms, `.simform` / `.simscene` brackets, a column per stage (fitted top view of the drawing, inflation settings, form cards, scene cards), sizes per part and a size bar. Mock iterated with Guy as an artifact first.
- **Built: one form card everywhere** (`ui/FormCard.tsx`): Forms tab and overview share it; corner buttons **Save as .simform** and **Delete** (a question first; Recent: Remove). Size on the card. Real form sizes in a file: 1.2–4.7 MB (not 0.5).
- **Built: Scenes mode** (4th mode; internal id still `render`): `state/scenes.ts`, `ui/RenderPanel.tsx`, scene layer in `viewer/Viewport3D.tsx`. Panel **Scene | Studio | Export**. A scene is a tree of **items** (kind form / group / model-later) with parents, styled like Draft's Shapes tree (guides, eye, drag onto an item to hang it there, keeps it in place). Picked item: KeyShot-style handles (move arrows, turn rings, size boxes at once; three TransformControls), World / Form axis, Blender keys G / R / S + X / Y / Z, Enter / Esc, Delete; exact position / rotation / size %, Flat / Wall / Standing, Drop to floor, Reset. Size is even. Material per placed form via the left palette (never the form). Studio: lights, background, Floor and shadows. Export: picture + Render. Scenes in the .simflate and autosaved (`simflate.scenes.v1`); first-slice scenes upgraded. Forms lost its Render tab.
- **Checked (browser copy, Guy's window untouched):** finish prompt all four buttons, Zebra, Inflate keeps its material; overview (delete question, open form/scene from it); Scenes: three forms with their own materials, Stand up / presets, tree with a group and a hung form, combined handle shows, reload keeps scenes, Draft tree unchanged. A startup crash from first-slice autosaved scenes found and fixed.
- **Not checked:** dragging the handles / G R S with a real mouse; Render to file from a scene; saving + reopening a .simflate with scenes; the dev window itself after the last reload.

---

## Session 34 — 2026-11-18 · Export tab in every mode; scenes and AI flow planned

- **Guy asked** (from "Simflate - Suggested features Rev H"): prepare for the full AI workflow (batches of panels saved out; forms combined into one scene/assembly that comes back into Simflate to render), and make the export buttons consistent.
- **Built: Export tab in every mode.** Right panel tab rows: Draft **Shapes | Export**, Inflate **Settings | Export**, Forms **Forms | Render | Export**; Export always last. Top-bar **Quick export PNG** and **Export outline** removed (top bar keeps the AI switch). Each Export tab: PNG of the main view at **1K / 2K / 4K** (remembered, 4K default); Draft adds outline DXF/SVG (selected or all); Inflate adds the 3D model exports (no need to save a form first) and the outline; Forms as before. Inflate / Save form footers stay on every tab; the tab row is sticky; leaving a mode returns it to its main tab. New `ui/src/ui/ExportTab.tsx` (shared `PanelTabs` + `ExportTab`); `quickPng(longSide)`.
- **Checked:** type check + housekeeping green; dev window reloaded (captured: top bar clean, Forms tabs unchanged). Guy to click through Draft / Inflate Export tabs.
- **Agreed for next session (Scenes):** saving a scene puts **copies of every form it uses into the project file** (as This file / Recent works today: Recent forms can be pulled in, and are saved into the file only when the file is saved).

---

## Session 33 — 2026-11-18 · Installed-copy check, Inflate dial, tidy-ups

- **Installed 1.1.3 (session 32 build) validated:** `mcp-validate.py --steel --force` on the installed copy: 19 / 19 pass (Fast 9.5 s; Steel Rev A 268 s, Rev B 419 s, both 61.3 mm / 2.29 L, ring within ±10 mm; folder batch, sweep, save / reopen, exports). Real-drag check skipped (installed builds have no testing tools, by design). The Claude for desktop job was skipped (Guy: Claude Code tests it the same way).
- **Installer:** Repair over an existing copy had trouble reading its files until Guy waited for and approved a Windows Defender / security pop-up (see HANDOFF).
- **AI port clash:** the dev window and the installed copy both remember their switch and want 47830; the second now says "Another Simflate window … already has the AI connection" instead of "try another port" (there is no port field). `src-tauri/src/mcp.rs`.
- **Inflate tab dial (Guy's design):** the Inflate icon is now a full pressure dial (`PressureDialIcon`, `ui/icons.tsx`). The needle spins whenever a run goes (Claude's runs too); a run that finishes (settled) while you're on Draft / Forms turns it green; going to Inflate clears it. Stopped / errors: no green. `sim/inflateBadge.ts`, CSS `.dial-running` / `.dial-done`. Tab icons 24 px, the switch kept at its original size (icons overhang with negative margins). Toast idea ("finished: 44 mm, 2.2 L") parked: Guy open to seeing a mock.
- **Internal weld lines while inflating (view only):** the raw live mesh shares internal-weld points between both sheets, so their normals averaged up and down → sideways → hard bright lines along every internal weld (reproduced: same with Welds on and off; the finished Smooth mesh never had them, which is why toggling Welds after a stop seemed to "remove" them). `softenInnerWelds` (Viewport3D) shades internal weld points (weld points not on the top sheet's boundary) with top-sheet faces only. Outline / hole rims unchanged; results untouched. From below, those points may look a little dark during a run. Guy: better, still a bit janky (the groove is real geometry).
- **Corners** stays in the bar, greyed (value kept) while Smooth is off, so the bar no longer jumps. `NumField` got `disabled`.
- **3D display switch** level with Smooth: it borrowed `.small` (hint text, margin-top 4 px).

## Session 32 — 2026-11-17/18 · Weld styles, corners, Fast Rev B, AI switch and Settings

**Guy asked for:** fix the installer (Abort / Retry / Ignore); the weld look (smooth bump, gentler ripples, non-destructive); then, after studying his weld photos, darker oxide bead / crown highlight / gradual rainbow (idealised photoreal); weld styles kept side by side for Steve; check every solver with welds, flat areas and plates; a corner-radius setting; the AI switch as a throw switch with a round knob; the AI connection always reachable (Settings cog).

- **Installer:** Claude for desktop keeps `blownsim.exe --mcp-stdio` running from the install folder, so NSIS couldn't overwrite it. `NSIS_HOOK_PREINSTALL` now stops programs whose path is in `$INSTDIR` (never a dev copy). Guy's dev window had also failed to start (damaged incremental debug build: `cargo clean -p blownsim`).
- **Working method (Guy):** changes go into his running dev window (`npm run app`, live reload); installers only for release tests.
- **Weld styles** (`viewer/materials.ts` `tigRev`, `LookPalette.tsx`): click Weld = on / off; **long press or right-click = a row of styles**; the pick is remembered (`finishOpts.weldRev`, default **A**). A = as shipped (unchanged). B = dark oxide bead drifting copper / plum / blue-grey / gold over ~10 cm, half-round over the cut edge (one crown highlight), fine ripples on the crown only. C = clean bright TIG (silver crown, crisp ripples). D = fused edge, no filler (narrow copper rim, strong drifting rainbow). B-D round the polished seam on coated finishes too. Key finding: with Show thickness the cut-edge strip reads distance 0 to the weld, so ripples were straight bars there (the "barcode"); B-D measure across the strip from the seam's middle (`tigThick` uniform). Slopes are analytic (no 2×2-pixel steps) and ease off far away. Guy's photos saved in `docs/private/weld-look-2026-11-17/ref-*`.
- **Welds off:** the cut edge is shaded as a half-round nose (iridescent showed it as flat green tape).
- **Corners** (beside Smooth, mm, default 3; 0 = sharp as drawn): the finisher's subdivision and Taubin passes slid outline points along the seam and rounded corners by about a mesh spacing. Corners turning > 35° are now pinned, then rounded to exactly the radius in plan with the sheet beside eased along (`finish.rs` `corner_radius_mm`, `round_corners`; `bs_finish` takes it; < 0 = as before). Guy: good.
- **Plates check** (one piece: outline, weld line, flat loop, top-only clamp R5, bottom-only clamp R20, Gap 20): Steel A/B hold (top sheet ≤ +10, bottom ≥ −10, flat loop together), slow; **Fast tipped over** (261 mm, 40 % stretch). Reference / Symmetric / Geometric are not offered with flat or clamp areas (by design; greyed in the list).
- **Fast Rev B (held level)**: the free seam is kept level as well as centred (best-fit plane of the weld points removed each substep). Test piece 90 mm / 3.07 L / 9.7 % (Steel 95 / 3.0), 36 s; plain pieces identical to Rev A (77.9 mm, 2.71 L).
- **AI connection:** set_settings / inflate refuse Reference, Symmetric, Geometric on pieces with flat or clamp areas (the app had switched to Fast silently).
- **AI switch:** a throw switch whose knob is a circle with an even gap; the knob's ring is the working ring; paused slides right (orange pause). Always shown in the desktop app: grey when the connection is off.
- **Settings cog** beside File / Edit: Settings window, **AI connection** section: switch "Let AIs drive Simflate" (one door for every AI, several at once), copy for Claude Code, Claude for desktop (this copy's program path), other apps. The AI switch opens it when off, or on long press / right-click.
- **Reference fold (analysis, nothing changed):** Guy's rectangle shows one deep fold mid long side, also on Final. CLI test 600 × 300, P70, 1 mm: flat sheets and 0.5 mm waviness give the same single central fold (`runs/ref32-rect-imp0`, `-imp0.5`); the piece is inflated very hard (peak plastic 36-41 %, ~2.5 bar, near-round section), so one fold is plausible. Next: the same at gentler pressure.
- Checked: Rust tests 46 + type check; renders of each weld style at 1.2 / 3 mm; corners at −1 / 0 / 3 / 10 mm; the weld-style row and the round switch in a test browser; Settings window layout in the browser (its AI part only runs in the desktop app).

---

## Session 31 — 2026-11-17 · AI connection (MCP), first slice of Rev H feature 8

**Guy asked for:** an MCP connection built into the desktop app so any AI, including Claude Code, can drive Simflate with its own commands and see what it shows; local only, a switch to turn it on, free tools only. Key controls first, then more detailed ones. Mid-session: it should also make SVGs, or take files from folders it's given, inflate them one by one and save Simflate files there (Claude Code or Claude for desktop).

- **Design (simplest that works, DECISIONS session 31):** the Tauri shell (`src-tauri/src/mcp.rs`, no new crates) listens on `127.0.0.1:47830` for MCP's Streamable HTTP and passes each message to the window (`mcp-request` event); the window (`ui/src/mcp/bridge.ts`, `tools.ts`) answers from the stores and the app's own buttons and replies (`mcp_reply`). Why: the state lives in the UI, so the tools are short and do what a person does. Host / Origin must be localhost. Switch: About & diagnostics → AI connection (remembered); `SIMFLATE_MCP=1` starts it on.
- **Tools (34):** get_state, set_mode, new_drawing, add_shape, set_shape, delete_shapes, move_shape (the tree's drop logic, now shared in `model/treeMove.ts`), ui_drag_row (real drag events on the tree in the window), set_layer_visible, select, undo, check_drawing, get_settings, set_settings, apply_preset, inflate (presses Inflate, waits until settled), wait_until_settled, stop, get_results (height, volume, on plates, stretch, split risk, weight), measure_heights (z range of each sheet inside a shape, less others, away from edges), set_frame, frame_history, set_view (looks, smooth, welds, plates, position), screenshot (board as SVG → PNG, or the 3D canvas; optional save), save_form, open_form, save_project / open_project (paths, no dialog), import_file (SVG / DXF / DWG / .ai; layer names set line types incl. Clamp top / bottom / hole; Simflate's own SVG exact), import_svg_text, export_svg, export_mesh (OBJ + MTL / STL), list_folder, write_file.
- **Claude for desktop:** `scripts/simflate-mcp-stdio.mjs` (stdio ↔ the local URL, no packages).
- **Snag:** a network filter on this laptop turned Content-Length replies into "chunked" without chunking the body; replies are now sent chunked (and chunked requests read).
- **Claude Code connected:** `claude mcp add --transport http -s user simflate http://127.0.0.1:47830/mcp` (user scope) → ✓ Connected; a headless `claude -p` run called get_state and screenshot and described the board correctly.

**Checked on the real desktop app** (a second copy with its own WebView2 data folder, so Guy's open window and autosave were untouched): test piece 400 × 300 outline, flat weld loop Ø70 (Inflate off), clamp ring Ø160 top + bottom, hole Ø80, Gap 20.
- Fast: settled in 6 s, 44.6 mm, 2.19 L; ring (12 mm in from its edges) top 9.15…10.00, bottom −9.99…−9.18: held at ±10.
- Steel Rev B: 230 s, 61.8 mm; ring 9.07…10.00 / −10.00…−9.20: held. A tall fold stands up by the flat loop.
- **Steel Rev A: crumpled into a ball** (270 s, 138 mm, 0.54 L, split red, ring breached to +25.6 mm); the same with the flat loop made Construction (117 mm, breached). Session 30 saw Rev A hold this ring in the browser (WebAssembly); the desktop runs the native multi-core build with the same settings. Not chased: for next session.
- Save project to a path → New → open it again: 4 shapes with line types, Inflate off, Top / Bot / Hole, Gap 20 and the form all back.
- Drag in the window (ui_drag_row): flat loop into Clamps, reordered below the hole, back into the empty Weld layer (heading appears mid-drag), Inflate still off.
- Folder batch: two SVGs written by the AI (outline + weld line; hexagon + "Clamp top" group) → listed → imported (line types from group names) → inflated → form saved → `<name> Rev A.simflate` beside each.
- Pictures of board and 3D, Zebra look, frame scrub and history, OBJ (smooth, with MTL) and STL (raw) export.
- Housekeeping (Rust tests, type check, wasm); desktop shell tests 7 (2 new: base64, local callers only).

**Then (Guy): the first test report** (`Simflate MCP – test notes for the developer.md`, from a Claude client in the desktop app's browser pane), all items addressed:
- **Security (high):** POST must be application/json (415), Origin must be the server itself, Sec-Fetch-Site same-origin / none (403). Checked: text/plain 415; evil.example, localhost:1430 and cross-site 403; JSON 200; Claude Code still ✓ Connected.
- **Argument checking (high):** every call against its schema. `set_mode {mode:"banana"}` → error with the three allowed values, mode unchanged; misspelt and mistyped arguments named.
- **Never settled / long calls (medium):** waits end when the run is steady (< 0.5 % over 30 frames) and stop it; inflate and wait_until_settled wait 45 s by default and return progress (elapsed, frames / s, last-10-frame change). The report's case rebuilt (405 square, 225 weld loop, Ø630 top clamp, 707 × 737 bottom, Fast Final P100 0.15 mm gap 50): four calls of ≤ 47 s, steady at frame 191 after 162 s, 50 mm, 4.31 L (report: still running after 10 min).
- **Efficiency:** inflate takes settings (one run); set_settings / apply_preset no longer re-run (results list `changed_since_run`; save_form refuses until re-run); **sweep** (pressure 60 / 80 / 100 on Draft: 3 rows in 39 s); screenshots 800 px, 3D as JPEG (26 KB); `Simflate --mcp-stdio` stdio bridge in the app itself (initialize + ping answered).
- **Low:** tool annotations; structuredContent; ui_drag_row hidden outside dev builds; one shared project stated in the instructions. 35 tools.
- Desktop shell tests 8 (new: chunked reply decoding; local-callers test extended).

**Then (Guy): validate it properly on Windows (reinstalling is fine; Mac later).**
- **Window picture:** screenshot `view: "window"` (Windows PrintWindow, full content: dialogs and panels, even when covered, no mouse or screen use). Checked: About & diagnostics with the AI connection row (switch On, address, calls, copy link) laid out cleanly.
- **Testing tools** (`ui_click`, `ui_drag_row`) listed in dev builds or when started with `SIMFLATE_MCP_DEBUG=1`. The switch clicked Off from inside the app closed the port at once.
- **`scripts/mcp-validate.py`:** 18 checks end to end (safety, argument checks, drawing, Fast ring ±10, results, pictures, no-re-run, form, project round trip, move and real drag, folder batch, sweep, exports), `--steel` adds Steel Rev A / B. Dev copy: 18 / 18 in ~35 s.
- **Release program** (`target/release`, what the installer holds, no dev server): all pass except the first call on a fresh start, which hung while the window was still loading: the shell now answers "still starting" until the window says it is listening (`mcp_ready`). **Steel Rev A crumples the clamp ring here too** (ring −16.8…+20.7 mm; Rev B 9.06…10 / −10…−9.19 held): a solver issue, not the connection.
- **Rebuilt release + installer** (`Simflate_1.1.3_x64-setup.exe`, 184 MB, OpenCourant check passed; copy in `D:\Gaia\Projects\Stephen Newby\Simflate pending test\Windows\`, not on GitHub): validator 18 / 18 from a cold start; `--mcp-stdio` works from the windowed release program (ready ~20 s after a cold start, "still starting" before). Installing needs Windows' admin prompt, which can't be approved from Claude's sandbox: Guy runs it. Claude for desktop config written (Store app: `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Roaming\Claude\` and `%APPDATA%\Claude\`) pointing at `C:\Program Files\Simflate\blownsim.exe --mcp-stdio`.
- **Board grouping, as in Illustrator (Guy: Steve knows Illustrator; the tree stays by type, no group marker in it):** a click selects the whole group; double-click opens it (the rest fades, clicks pick single lines; Esc or double-click on empty board closes); right-click on the board (no drag: right-drag still pans) gives Group / Ungroup / Delete; Ctrl+G / Ctrl+Shift+G and Edit menu. Guy checked double-click with a real mouse. AI: `group_shapes`; shapes report their group; `ui_board_click` testing tool (synthetic clicks were unreliable: pointer capture threw for them; now caught).
- **Steel Rev A crumpled clamped pieces (Guy: most pressing):** not the multi-core build (one core identical). Rev A's snap-back after the solve can't hold a clamp area; two gentler fixes failed. With clamp areas drawn Rev A now holds the plates in the energy (Rev B's way): clamp ring 2.30 L, ring exactly ±10 mm (was 0.51 L, +26 mm). Plain plates unchanged. Tuning log session 31. `blown-core` example `replay` + AI tool `export_run_inputs` reproduce an app run outside the app.
- **Who is driving (Guy: his thickness change landed in my test run):** first a bottom bar with Take over / Hand back, then (Guy) one two-sided switch in the top bar: **AI** in a circle (blue, turning while an AI works) | pause sign; paused slides to the pause side (orange) and greys the AI side; while paused, changing tools answer "Paused", reading still works, waits end; `resume_control` when the person says carry on in chat. Validator check added (needs `SIMFLATE_MCP_DEBUG=1`).
- **Weld look (Guy, discussion only, nothing changed):** low-definition, stripy bead and zigzag heat-tint line, on any mesh. Causes: the bead is a screen-space bump (derivatives per 2×2 pixels), high-contrast evenly spaced ripples, a thin saturated blue band on a distance measured in the flat pattern (follows every pleat). Proposed: A analytic bump, B softer scalloped ripples, C calmer smoothed tint bands (one look change, compared side by side), D real bead geometry later.
- **Installed (Guy):** validator 18 / 19 with `--steel` on the installed copy (only Steel Rev A's ring fails: the known solver issue). The installed program is `blownsim.exe`. Claude for desktop (Store version) reads `%LOCALAPPDATA%\Claude-Data\claude_pzs8sxrjxfjjc\claude_desktop_config.json`: Simflate added there (backup `.before-simflate`); it hadn't loaded before, so it used screen recording. Validator now starts from known settings (leftover sweep pressure gave 62.6 mm instead of 44.6).

---

## Session 30 — 2026-11-17 · Shapes list columns, line colours, held wash, clamp faces at the weld

**Guy asked for:** per-row switches in columns (C4D-style) instead of an options row under the type buttons; Top / Bottom ticks instead of Both; weld red, top clamp orange, bottom clamp yellow, both dashed; no stacked fills; errors that don't look like weld lines but still circle the spot; edge radius not drawn; no plate face positions with clamps (a clamp grips at the weld).

- **Shapes list columns:** status (⚠, click: select and zoom to the spot) · name with type-coloured icon · Type (dropdown, per row) · Inflate (✓ / ✗ on closed weld loops) · Top · Bot (plate ticks; one must stay on) · Size. The four type buttons stay (always shown, so selecting never moves the list) for setting several shapes at once. Draft's panel is 392 px wide.
- **Board:** weld lines solid red, top clamps orange dashes, bottom yellow dashes, both = orange and yellow dashes end to end; construction thin grey dots. Selection keeps the line's colour (thicker, blue glow). No per-shape fills: one grey wash, drawn once, where the sheet won't inflate (flat weld loops, and areas held by both plates; a plate with no clamp drawn is full).
- **Errors:** the line is no longer restyled; the red circle stays, with a "!" badge. Clicking a Weld check message or a row's ⚠ zooms to it. New check: clamp areas on the same plate that cross.
- **Clamp plates:** both faces always at the weld when clamps are drawn (`Plates::build` ignores gap and offset then); Inflate shows only each shaped plate's R ("at the weld" for a full one). Gap and offset are kept for plain max-height plates.

**Checked:** 44 Rust tests, type check, wasm; in the browser: columns, ticks, zoom-to-problem, wash, a clamped mirror inflating on Fast.

**Then (Guy):** grey shows the material, not "won't inflate"; hide line types; 3D lines as in Draft until inflating; shaped plates in 3D.

- **Fills** (`model/areas.ts`, shared by Draft and 3D, worked out with polygon-clipping so overlaps make one area): grey = the material being inflated (cut-outs left open; a cut-out turned into a weld fills grey); light red = won't inflate (weld loops with Inflate ✗, and areas held by both plates).
- **Show strip** (Shapes): Outline / Weld / Clamp / Constr. chips with eyes. A hidden type isn't drawn, picked, snapped to or selected by Ctrl+A; its rows dim; it still counts when inflating. While Shape builder is on, lines other than outlines fade to 20%.
- **3D** (`viewer/drawing3d.ts`, colours read from the stylesheet): before inflating, the drawing as in Draft laid flat (fills, white outlines, red weld lines, orange / yellow dashed clamps; no construction). Once a frame exists, only the starting outline (outline and cut-outs), white, faded. Plates switch now draws clamp-shaped plates: the clamp areas (even-odd), face at the weld, edge rounded with R, full plate where none is drawn; faces stand a hair off the sheet so they don't flicker.
- `--weld` renamed `--warn` (it was only the amber of unsaved / split warnings; the 3D outline used it too, now white).

**Checked:** tests and type check; in the browser: fills, hidden clamps, builder fade, 3D before and during a clamped inflation.

**Then (Guy):** layers like KeyShot's tree / Illustrator, with drag and drop; clamp holes made explicit; R limited like a KeyShot slider; clean 3D plates whatever is drawn; brighter column names.

- **Shapes tree** (`ui/ShapeTree.tsx`, replaces the Show strip and the Type column): a layer per type (Outline, Weld lines, Clamps, Construction; empty ones hidden), collapsible (remembered), with a layer eye and an eye per line (`Shape.hidden`; view only, still inflated). Each layer shows its own columns only (Weld: Inflate; Clamps: Top, Bot, Hole), names in 11.5 px light text. Clicking a layer's name selects its lines. Drag a row within a layer to reorder, onto another layer's row or name to change its type (open lines can't go to Outline or Clamps); blue line / box shows the drop. The type buttons stay for several at once.
- **Clamp holes:** `Clamp.hole` (TS and Rust). Areas on one plate now join (nested or overlapping, no more even-odd and no crossing error); a Hole is cut out of the plates it's ticked for; a plate with only holes is a full plate less them. Drawn with finer dashes. Rust test: nested areas join, a hole-only side, R cap.
- **Edge radius limit:** half the plate's widest part (its deepest point): a larger R typed settles back to it (Inflate field, whole mm), and the solver caps it the same way.
- **3D plates** are drawn from the solver's own depth rule on a grid, cut at the edge, so they match what the sheet meets and can't fold over. Old snapshots' plate loops still draw.

**Checked:** 45 Rust tests, type check, wasm; in the browser: tree, eyes, drag into another layer (script-driven drag events), hole wash, R 400 capped to 117 on a ring, 3D plates before inflating.

**Then (Guy):** clamp plates need a distance after all, but one, not two: the gap between the plates, centred on the weld (the sheet finds its own way). Light red only for weld loops kept flat: clamps can't predict it (a gap may let them rise). One checkbox for every on/off column.

- **Clamp gap:** Inflate's Clamp plates row has Gap (mm, 0 = held flat; switching on starts at 0). Faces at ±gap/2 (`Plates::build`; the offset is only for plain plates); a side with no clamp drawn is a full plate there. Rust test: gap centred on the weld.
- **Light red** = weld loops with Inflate unticked only.
- **Checkboxes:** Inflate, Top, Bot and Hole are the same box (✓ / empty); Top and Bot tinted by plate. Eye tooltips say hidden lines still count; the Construction layer says "not inflated".
- **Ticks, not boxes** (a box read as another rectangle icon): a bold ✓ alone, faint grey off, lit on (Top orange, Bot yellow, Inflate / Hole white), like the eye. **Column names** in a layer heading are lit if any line in the layer has it ticked (hidden lines too), faint if none, so a collapsed Clamps layer still shows there's no top clamp. Open, the names are column labels and always lit; only a collapsed layer dims them.
- **Names follow proportions** (`shapeLook`, `displayName`; a renamed shape keeps its name, the icon still follows): rectangle → Square; ellipse / circle → Circle or Ellipse; pill → Circle, Rounded square, Square, Pill or Rectangle; triangles → Equilateral, Isosceles or Triangle (from the real side lengths); diamond → Square diamond; regular polygons by side count (Pentagon, Hexagon, Octagon …, 4 sides = Square diamond), stretched ones stay Polygon. Pen, path, text, egg and star are left as they are.
- **Weld check** laid out: a status line (Sealed: ready to inflate / n things to fix), then two columns (Pieces, Cut-outs, Weld lines · kept flat, Clamps · holes, Weight, Tidied; empty rows left out), the problems, and the help folded under "How lines work".

---

## Session 29 — 2026-11-17 · Steel Rev B plate fix, flat regions, clamp areas, Draft line types

**Guy asked for:** finish the Steel Rev B check on example form 2; then Steve's Clamp area (F3) and Flat regions (F2) as Guy redesigned them: clamp shapes drawn as a line type, Top or Bottom (or both), turning Plates on Inflate into shaped plates with an edge radius and each plate's position; a "don't inflate" switch on weld loops; option settings in their own place so the line-type buttons don't jump; slight colours telling top from bottom; and a bigger, resizable Shapes list (Photoshop / KeyShot style, auto-fitting first). Bowl = full bottom plate + top ring clamp; wall mirror = top clamp + full bottom plate.

- **Steel Rev B on example form 2:** edge matches Reference (Rev A folds over, 179°), but the flat face was too small (7 % v 29 % at 1 mm). Cause: Newton stalled at the plate face (the push-back switched on with a kink, steps cut to ~0.0002). Fix: smooth push-back over a 0.2 mm band past the face (`plate_band_mm`, `plate_stiffness`). Now 16 % / 28 % / 33 % against Reference's 29 / 39 / 43 % (true rest: tighter settle and 10–10 000× stiffness change nothing). Tuning log.
- **Draft line types:** fourth type **Clamp** (closed loops) with Top / Bottom / Both; **Don't inflate inside** switch on closed weld loops. Both live in a fixed-height options row under the type buttons. Shapes list: a type column ("weld · flat", "clamp · top" in its tint), the list fills the panel's free space, a grip below it sets a height (double-click: back to auto; remembered per browser). Clamp tints share the plates' amber: top warmer, bottom rosier (`--clamp-top/bottom/both`). Board: clamps dashed and lightly filled, flat loops filled. Line types import dialog and SVG/DXF export know Clamp (layers Clamp / Clamp top / Clamp bottom).
- **Flat regions (F2):** `Piece.flats`; triangles inside take no pressure (`SheetMesh.pressed`), top and bottom alike so the pressed surface stays closed. Sheets inside aren't tied: they stay within ±2.4 mm (Fast) where a quilted loop rises ±13 mm.
- **Clamp areas (F3):** `Piece.clamps` → `plates.rs`. Each plate takes its side's areas (even-odd, so a ring = two loops; a side with none = full plate), rounded edge (quarter circle, radius per plate). The solvers read per-point limits once a frame (Fast's plate step, Steel Rev A's clamp, Rev B's push-back). Mesh: rows of points on the clamp line and one radius either side. Faces may sit at the weld (0) when shaped. Inflate: "Clamp plates" switch (starts both faces at 0, a mirror), Top / Bottom rows with face position and R, tinted by side. The 3D view doesn't draw shaped plates yet.
- **Reference, Symmetric, Specified geometric** don't know flats or clamps: shown "(not with flat or clamp areas yet)" and the solver falls back to Fast.

**Checked:** 44 Rust tests (new: flat loop not inflated, clamp holds the middle flat, plate shapes, ring clamp), type check, wasm, CLI runs and renders (mirror, wall mirror, bowl on Fast and Steel), the Draft panel and a clamped and a flat-centre mirror inflating in the browser. Known: on the Medium mesh a 10 mm clamp edge is wavy (the mesh spacing, ~9.5 mm on a 600 × 400, is as wide as the fillet); Final is clean. Not checked: the desktop app itself, a Mac.

---

## Session 28 — 2026-11-17 · GitHub space, Weight, Split risk, thickness and plate studies, plates on Reference

**Guy asked for:** old installers off GitHub (keep installers locally; don't get near the free limit, delete only when needed); Steve's quick wins from `Simflate - Suggested features Rev H.docx`, starting with the weight readout, then the split warning (no test data, Steve too busy: "tests would increase accuracy"); why very thin sheet is needed on Fast / Steel; the sharp crease where the sheet meets the Max Height Plates; plates on Reference; big solver changes as Rev A / Rev B side by side.

- **GitHub space:** v1.0.0 installers saved to `D:\Gaia\Projects\Stephen Newby\Simflate 1.0 installers\` (sizes checked), then the draft release and old build downloads deleted from the private repo (now 0 MB). Builds expire after 7 days, no release uploads; housekeeping warns at 350 of 500 MB. Rule in `CLAUDE.md`.
- **Weight (F1):** `model/weight.ts`, stainless 7.9 g/cm³ × thickness × drawn area less cut-outs × 2. Bottom bar and Draft's Weld check; saved forms use their own; tooltip lists each piece. Bottom-bar drop-out widths reworked so no readout is cut off.
- **Split risk (F12 + F23 as one look):** `sim/splitRisk.ts`, `splitWatch.ts`. Equivalent strain per triangle (flat drawing vs inflated), stretching only, ~2 mm patch, limit 40 %, welds two-thirds. Square-root colour scale (Guy: it read all green, then suddenly yellow). Three worst places ringed (face the camera). First red frame: dot by "Split risk" (label turns the same colour) and on the timeline, unsaved-file orange (`--weld`); either jumps there.
- **Thickness study (no change made):** Fast at 1 mm matches Reference's draw-in but has half its folds; thinner gets the fold count in the wrong places. Not a slider bug: fold formation (mesh-tied bending floor, hinges yield all at once). Tuning log.
- **Plate edge study:** Fast's plate edge matches Reference at the same thickness (0.18 mm: 62° v 57°; 1 mm: 28° v 35°): the sharp lip is what 0.18 mm sheet does. **Steel is the problem**: a flat drum with steep walls (107° folds at 1 mm, Reference 5°). Tuning log.
- **Plates on Reference / Symmetric:** two OpenCourant rigid walls with the plate friction; starter reads them; square and outline runs check. App: plates row shown on Reference; target height above the plate stops at the plate.
- **Solver revisions:** `solverRev` → `SimSettings.rev`, CLI `--rev`; drop-down lists "Steel · Rev A" and "Steel · Rev B (plates)". Steel Rev B adds the plates to its energy (stiff push-back) instead of clamping after each solve. **Built, not yet compared** (runs `plt-steel-rev0/1` were going at session end).
- Tried and dropped: Fast "plates in every pass" (Fast has one pass per step: no change) and 304 fold hardening (no change at the plate edge, fewer folds at 1 mm). Fast has no Rev B.

**Checked:** 40 Rust tests (new: plates become two rigid walls), type check, wasm, CLI; weight numbers (300 mm square 1.42 kg; Gherkin 139 kg); Split risk on saved Reference runs and a live run (3.6 ms a frame at 9 400 points); bottom bar fit 1100–1920 px; headless screenshots. Not checked: Steel Rev B result; plates on Reference in the app itself (CLI only); a Mac.

---

## Session 27 — 2026-11-02 · Illustrator shapes that touch, .ai files, hairlines, X fine on Steel

**Guy asked for:** a more snaking radiator concept (Shape Builder outline in Illustrator, welds on a red layer) that failed the weld check with 24 errors; then the hairlines, a higher Steel mesh limit, a way out of analysis looks, an Iridescent shift slider and .ai opening. All of it goes towards 1.1.3; no installer built.

- **Touching outlines:** the outer edge passes through a top cusp twice, and two islands touch themselves where lobes rest on a straight edge. Illustrator's clipboard rounds relative moves, so those touches arrive as tiny crossings. The outer edge was then rejected, so all 18 welds reported as outside an outline. `model/heal.ts`, in `buildPieces`: parts within 0.1 mm share a point, loops split there, copies and scraps under 0.5 mm dropped. The radiator: 8 loops become 1 outer + 11 cut-outs.
- **Problems show where:** `Problem.at`, a red ring on the board and in the Line types preview. Knock-on weld errors are held back while an outline is rejected.
- **Hairlines:** the dotted stepped lines came from Welds on, not the mesh. The weld distance jumped to 1000 past a 40 mm grid search; edge pixels of tiny triangles then read a distance beside the weld. Now smooth up to 40 mm (`viewer/tigBand.ts`).
- **X fine on Steel:** already in the solver; now offered and sent through for Steel. Guy: seems okay.
- **Faster fillet:** weld junctions found in one pass, not a scan of every triangle per seam point. Radiator on Final: 7.6 to 3.5 s in a slow test copy.
- **Smoothing bar:** built, then removed at Guy's request as smoothing is now quick enough.
- **Analysis looks:** pressing the active one again returns to the finish, also after a trip to Draft.
- **Iridescent Colour shift:** slider, Edges to All over. Its default is the old look.
- **.ai files:** drag and drop or Import (`io/importAi.ts`), read from the PDF copy inside. Guy: works well.
- Paste message said "Pasted from pasted from", and layered Illustrator pastes skipped the size-switch message. Fixed.

**Checked**
- Guy's real clipboard copy reproduced all 24 errors before the fix, and gives 1 piece, 11 cut-outs, 17 welds after. Filled area 426,562 mm² against 426,563 from the file. Plain shapes unchanged; real overlaps and open outlines still caught. Mesher accepts it; Guy inflated it (Fast, Final, 0.15 mm, pressure 100).
- Circle with Welds on, before and after: hairlines gone, weld band the same.
- Fillet: OBJ, STL and JSON byte-identical on the radiator before and after.
- .ai: the real file through the app's Import matches the paste. Curves, CMYK, form XObjects and non-PDF files with made-up files only. Desktop file picker route compile-checked; Guy's use of the import worked.
- 39 Rust tests + type check. Not checked: a KeyShot bake for the hairline fix; .ai or these changes on a Mac.
- CLI at default settings stayed under 5 mm on this radiator and wrongly suggested it barely inflates. Judge shapes like this in the app.

---

## Session 26 — 2026-11-01 / 11-02 · Intel Mac engine: the 20-minute starter fixed; universal engine; 1.1.3 committed

**Guy asked for:** the Intel Mac speed work; whether changes affect solver results; shorter summaries. Client's Mac: M1 2024.

- **The "~70x slower" figure was wrong.** The old test's 25 min limit was nearly all starter (19m43s); the engine had about 5.5 min.
- **Starter bug:** all samples were in `python_duplicate_nodes`, a loop over a count the no-Python stub never sets (`cpp_python_get_number_of_nodes(int *) {}`). OpenCourant's own main has the same line; its Windows release has real Python, so Windows is not affected. Fork commit a7702bb sets it (and `cpp_python_get_number_elemental_entities`) to 0. Intel starter 20 min -> 7 s. On the shipped arm64 starter the count read 0 on a CI M1 (macOS 15.8.2): luck. macOS 14 check was cancelled by GitHub.
- **Threads (engine):** virtual machines: 1 thread fastest on both chips (Intel 61/45/33/30 cycles/s on 1-4 threads; M1 174/159/123/115), samples show threads waiting. **That did not hold on the real M2:** 500 x 300 rectangle 855 s on 1, 629 on 2, 559 on 4; Symmetric square 25 / 97 / 166 s. App: 1 thread on Intel Macs and on small models on any Mac; larger models on Apple silicon unchanged.
- **Flush-to-zero:** no measurable gain in a full run (2251 s against 2057 / 2313 s); dropped. The first 99 v 61 cycles/s was noise.
- **Universal engine:** 4e4233a, run 41345080291, all 14 files both chips, packed (71 MB). The universal job's check looked for NORMAL TERMINATION, but the starter ends "with warning" on this model; it now looks for the restart file. Version 1.1.3.

- **1.1.3 parked (Guy):** published to the public copy, Mac installer built (run 41356298656), saved in `D:\Gaia\Projects\Stephen Newby\Simflate pending test\`, never opened or run. Checks to do are in `HOW_TO_TEST.md`, "To test later". Not sent to the client. Licence files not added yet.

**Checked** (final shape, point by point)
- Test model (7930 points): repeat 1-thread runs byte-identical on each chip; 3 threads vary between runs; across chips and settings max 0.0024 mm, height 120.23 mm.
- M2 rectangle at the app's stopping height (192.3 mm): 1 v 4 threads max 0.36 mm, mean 0.03; 1 or 4 v 2 threads max 1.1 mm, mean 0.12. Past that, near the end of the deck, gaps reach 26 mm (not what the app stops at). Square at 145 mm: max 0.002 mm.
- 40 Rust tests + blown-ref 2 + type check; Mac Rust checked for both chips. Not checked: the app on a real Intel Mac, the shape by eye, 1.1.3 installed.

---

## Session 25 — 2026-11-01 · Next-release planning

**Guy asked for:** features for the next release, with the client choosing the direction. No app code changed.

- Planning record is on this laptop only, not in git (Guy): `docs/private/BUILD_REQUIREMENTS.md`, the word-for-word discussion, the 3D inflator files, and the client document prompt.
- Intel Mac engine speed parked for now.
- Rule added to `CLAUDE.md`: keep a dated copy before bulk edits of `docs/private/`, as git can't restore it. Learned the hard way when an edit script wiped part of the list; restored and checked.

## Session 24 — 2026-10-31 / 11-01 · Reference on Apple-silicon Macs (1.1.2); Intel engine builds but is slow

**Guy asked for:** carry on with the Mac build; use the time between CI runs;
test with him on the MacBook (he installed 1.1.2 and ran Reference side by
side with Windows); run the pre-ship tests he couldn't; then finish so he can
share both installers.

**Mac engine (fork `guyarmstrong/opencourant-mac`, branch `macos`)**
- Build 10's reader fallback got the model read, then the starter stopped on
  `MAT/matl105.cfg`: the open reader didn't know Radioss **2612** (the
  starter's version) although `hm_cfg_files/config/CFG/radioss2612` ships, so
  it used the 2026 configs. Added 2612 everywhere the reader lists 2026
  (`FF_D00_2612`, name maps, folder hierarchy, version order,
  `getRadiossFileFormatPtr`); the fallback now points at 2612. Upstream main
  lacks it too. Build 12: **NORMAL TERMINATION**.
- CI: build folders cached (actions/cache, files dated 2000 except those
  changed since the cached build; recipes rewritten only when changed):
  **build step 16 min → 48 s**. Test programs get `</dev/null` and a time
  limit (the failed starter had hung 30 min); lldb dropped. A "Package for
  Simflate" folder (exec, hm_cfg_files, licences, BUILD.txt) is an artifact.
- Matrix build: Apple silicon (macos-15) and **Intel (macos-15-intel)** with
  the same recipes, `MACOSX_DEPLOYMENT_TARGET=11.0`, minos of every file
  logged, then a lipo job for a universal set. Intel compiles and computes
  the same numbers (energies match to 0.03 %) but runs **~70× slower** (12 % of
  the test model in 20 min); the test timed out, universal skipped.

**Simflate**
- `scripts/opencourant.mjs pack --mac <folder>`: packs the CI package into
  `vendor/opencourant-mac/` (36 MB, one piece, manifest of every file),
  renaming programs chip-neutral (`starter_macos_sp`, `Simflate Reference
  engine`, `anim_to_vtk_macos`); `unpack` picks the platform, restores the
  runnable mark on the Mac, and leaves an empty folder when nothing is packed.
  `tauri.macos.conf.json` bundles it. SOURCE.md for the Mac build.
- `crates/blown-ref`: platform tag `macos` for both chips; Reference offered
  only when the engine has code for this Mac's chip (Mach-O header check,
  `macho_has`, with a test); quarantine mark cleared from the engine folder
  once per session; leftover engines stopped with `pkill -f` (a Mac keeps 16
  characters of a process name).
- Solver list asks the app (`reference_check`) instead of assuming "Mac = no";
  label "(not on this Mac yet)"; Mac messages say Intel / not in this build.
- Diagnostics names "Mac build 84a0325" on a Mac. Version **1.1.2**.
- Share folder: `Windows\Simflate_1.1.2_x64-setup.exe` (built here) and
  `Mac\Simflate_1.1.2_universal.dmg` (public copy, free Mac minutes); Mac
  install note updated (Reference on Apple silicon; Intel later).

**Checked**
- Fork test model, Mac CI vs Windows: 21 energy checkpoints identical to
  every printed digit; same 111 113 cycles; Mac 8 min (3 threads) vs Windows
  11¾ min (one engine, 3 threads).
- Guy's 500 × 300 rectangle, Reference, same settings, MacBook Air M2 app vs
  Windows dev app: 192.3 mm both (95.1 / −97.1 vs 95.2 / −97.2), footprint
  472.1 × 285.9 vs 472.0 × 285.9, both stopped at cycle 90 100; Mac ~6 min,
  Windows ~9½.
- Symmetric square, same deck on both: every point within **0.001 mm** at
  t 0.0516 s (145.23 mm).
- Quarantine on the MacBook: a quarantined engine is killed (exit 137) and
  Apple's "can't check for malicious software" dialog appears; after Guy's
  Open Anyway the installed app records 01c3 (approved) and the engine has no
  mark; Reference ran with no prompts.
- Mac stop command on a compiled stand-in named "Simflate Reference engine":
  `pkill -f` stops it. Guy: Restore of Reference / Symmetric examples on the
  Mac keeps the solver; Copy summary correct (label fixed after).
- 40 Rust tests + blown-ref 2 + type check; Mac Rust cross-checked
  (`cargo check --target aarch64-apple-darwin`); gitleaks on the public export
  (only the known recent.ts key name).

---

## Session 23 — 2026-10-31 · Mac Reference port compiles; Mac icon, Mac clipboard, Height view, new defaults

**Guy asked for:** carry on with the Mac Reference port (he approved the
public fork); a Mac icon without the black tile, smaller like other Dock
icons; Illustrator copy / paste to work on the Mac (no Illustrator there to
test); whether other features need Mac end-to-end checks; Height view fixed
(only half the piece was coloured); Seam stiffness default 50 and Edge
ripples default 0 (not realistic); the nine example forms must keep working;
Intel Macs too (client has older machines); faster builds; a fresh chat.

**Mac Reference port (fork `guyarmstrong/opencourant-mac`, branch `macos`)**
- Public fork created, `macos` pushed, Actions on; workflow moved to
  `macos-15` (macos-14 images retire 2 Nov 2026; brownouts cancelled runs).
- Starter, engine, open reader and anim_to_vtk now **compile and link** on
  Apple silicon. Fixes (all `__APPLE__`-guarded or harmless elsewhere):
  off_t / fseeko / ftello for 64-bit offsets; `map<string,…>` (libc++ refuses
  const keys); superscript ² ³ as `'\xB2'` / `'\xB3'`; cpuinfo via sysctl;
  builtin-arch detection without `__unix`; `/proc` readers tolerate absence;
  no `malloc.h`; `RTLD_DEEPBIND` 0; `htobe64` via libkern; `my_real` outside
  the Python block plus all missing no-Python stubs; starter's own
  open-reader fallbacks (`HM_READER_LEGACY_INCLUDE_API`, `…_PART_API`,
  `HM_READER_NO_RBODIES_FROM_RIGID_PARTS`) forced on with `-open_reader`;
  C++ runtime chosen by `OC_CXX_LIB`; `endian_compat.h` for anim_to_vtk;
  `build_all.sh` builds starter and engine even if one fails.
- `Compiling_tools/macos/bundle_deps.sh`: copies every non-system dylib next
  to the programs, rewrites to `@executable_path`, ad-hoc signs. Runs without
  Homebrew (checked on Guy's MacBook, macOS 14.6, although everything says
  minos 15.0).
- Test run under lldb found the reader stopping with "CFG Kernel Not Loaded":
  the starter is version **2612**, the open reader only knows formats up to
  radioss2026, so no Radioss kernel loads (upstream bug: Linux open-reader
  builds fail the same way). Fix: fall back to radioss2026 when the format is
  unknown (`radiossblk.cxx`). **Build 10 (run 41213949485) with this fix was
  still running at the end of the session.**
- MacBook: Command Line Tools installed; Rust installed (user-local); conda
  g++ added. Its own builds compile but the starter can't start (conda g++
  uses libc++, GCC 16 emits `__cxa_call_terminate`): use GitHub's bundled
  programs on it instead. Homebrew .pkg downloaded to its desktop but **not
  needed** (needs macOS 15 and an admin; Guy can't update that Mac).

**Simflate**
- **Mac icon**: blue pillow cut out of its black tile, 80 % of the canvas,
  soft shadow (`scripts/make-mac-icon.py`, run on a Mac; `assets/icon-mac.*`);
  replaces `src-tauri/icons/icon.icns` only. Windows icon unchanged. Guy
  approved; final check is on the Mac.
- **Mac clipboard** (`clip.rs`, NSPasteboard via objc2-app-kit 0.3, already in
  the lockfile through Tauri): copy writes text + `public.svg-image`; paste
  reads SVG, marks it "illustrator" when Illustrator's types are present (so
  it's sized in points), and says "turn on Include SVG Code" when Illustrator
  copied without SVG. Paste message says ⌘C / ⌘V on the Mac.
- **Height view** ramps from the seam (the piece's own z = 0) to white at the
  top of each sheet. It used world z after the piece was set on the floor, so
  the top half saturated white.
- **Seam stiffness default 50**, **Edge ripples default 0**; forms saved
  without these keys keep 0 / 50 (`upgradeSettings`).
- `HOW_TO_TEST.md`: "On a Mac" checklist for a non-Mac user.

**Checked**
- Rust tests + type check (39 + 1 + dwg), `cargo check` and a pasteboard
  round-trip test (`clip::mac_tests`, ignored by default) **on the MacBook**.
- Playwright WebKit (Safari's engine) vs Chrome on the isolated preview: load,
  draw, Fast inflate, finishes, Save form, reload — identical (134.2 mm,
  11.5 %, 6 416 polys), no errors.
- All nine example forms open and "Restore shape + settings" brings back their
  own settings, in both engines (WebKit reports as a Mac, so Reference /
  Symmetric examples restore as Fast, as designed until the Mac engine ships).
- Height view and Seam 50 by eye (side + ¾ views); fresh pillow settles at
  135.4 mm (134.2 at 0).

---

## Session 22 — 2026-10-27…31 · DWG import, public Mac builds, slow starter found, diagnostics, Mac Reference port started

**Guy asked for:** DWG import; the Windows 1.1.1 installer for the work
laptop; free Mac builds without leaking his email or credentials (a new
public repo); the slow Reference start on the work laptop explained and
reported to OpenCourant; a check before every build for an OpenCourant fix;
a detector telling whether the starter's slow loop affects a computer (Mac
included); one place in the app for version, detectors and bug reports (the
logo); Tailscale for the work laptop and a Mac; **Reference must ship and
work on every Mac install**, like Windows.

**Built**
- **DWG import** (desktop): `crates/blown-dwg` (acadrust 0.6.7, MPL-2.0,
  pure Rust) turns DWG into DXF text for the existing DXF import (layers,
  colours, units, Line types). Import dialog converts in `open_file`; a
  dropped DWG goes to `dwg_to_dxf` as raw bytes. Browser preview says "save
  it as DXF" (acadrust's wasm needs wasm-bindgen glue). Tested on Guy's
  Pentagonal Nova DWGs (Cone Hub 133 × 89 mm, five holes).
- **Public copy for free Mac builds**: `guyarmstrong/simflate`, current files
  only, author = GitHub no-reply address (`scripts/publish-public.mjs`).
  History scanned with gitleaks + an email scan first: no secrets; Guy's
  gmail only in the private repo's commit authors.
- **Slow Reference start found**: OpenCourant `starter/source/model/sets/
  fill_igr.F` loops `DO I = 1, 10000` twice opening `ROOTNAME_NNNN.rad` →
  20,000 failed opens, ~1.5 ms each under Trend Micro (stack sampling on the
  work laptop). Reported: **OpenCourant/OpenCourant#67**. A binary edit (loop
  limits 10001 → 3, offsets in HANDOFF) was proven harmless (byte-identical
  models, planted file ignored) but **not shipped**: Norton holds an unknown
  edited exe ~21 s per launch. `scripts/check-upstream.mjs` now runs first in
  every `tauri build` and stops it if #67 is closed or a newer release is out.
- **File-open check** (`src-tauri/src/probe.rs`): a few seconds after start,
  best of 3 × 1,000 failed opens → the starter loop's cost here (fine < 5 s,
  noticeable < 15 s, slow above), kept in `file-open-check.txt`.
- **About & diagnostics** on the Simflate logo (click / right-click):
  version, platform, file-open check, Reference installed, OpenCourant
  release + #67, problem reports (engine panics and now screen errors) to
  read / copy, folder button, Copy summary.
- **Mac**: Reference and Symmetric shown greyed "(Windows only for now)";
  forms bringing Reference fall back to Fast; clearer message.
  `crates/blown-ref` is platform-aware (program names `prog("starter","_sp")`
  → `starter_macosa64_sp`, one engine on threads where no Intel MPI,
  DYLD_LIBRARY_PATH, pkill); compiles for aarch64-apple-darwin.
- Installers 1.1.1 (Windows + universal Mac) built on the public repo, in
  the share folder.

**Mac Reference port (in progress)**: OpenCourant has no macOS build; its
closed hm_reader has no Mac copy, but the repo's open reader (`reader/`)
does the same job. Local fork working copy `D:\Gaia\Projects\Stephen
Newby\opencourant-mac` (branch `macos` on cb760c2, one commit 7916201):
`Compiling_tools/macos/` (make_recipes.py writes the `macosa64` recipes from
`linuxa64` ones; md5.c written from RFC 1321 + test, passes all 7 RFC
vectors; build_all.sh; test model), `.github/workflows/macos_build.yml`.
Creating the public fork `guyarmstrong/opencourant-mac` was blocked by the
permission classifier — needs Guy's explicit OK at that step. Guy's MacBook
Air (M2, 8 GB, macOS 14.6, Tailscale `delaneys-macbook-air-2`, user `moe`,
SSH key `~/.ssh/simflate_mac`) has conda toolchain in `~/simflate-build/env`
(gfortran 16, clang, cmake, boost 1.92, metis, netlib lapack, openmpi) and
the OpenCourant source + extlib in `~/simflate-build/src/OpenCourant`;
Apple Command Line Tools were still downloading.

**Mistake**: stopped the vite on port 1430 that belonged to Guy's still-open
window (a second launch had failed); restarted it and Guy reloaded. Memory
note updated: check `blownsim.exe` first.

**Checked:** `npm test` (39 + 1 blown-dwg) and type check after each step;
src-tauri compiles; blown-ref compiles for aarch64-apple-darwin; DWG import
in an isolated browser test; About popup screenshots (browser + faked
desktop); starter timing kits and stack sampling on the work laptop;
original vs edited starter compared byte for byte; public builds green
(Windows + Mac).

---

## Session 21 — 2026-10-26 · Packaging 1.1, example forms, short screens, Reference start-up

**Guy asked for:** final Windows + Mac packages in a folder to share (Windows
tested by him on another laptop, Mac straight to the customer); the nine
forms from his screenshots preinstalled as examples; Recent capped at 30; on
his test laptop (wider aspect, shorter screen): tool columns that shrink, then
go two side by side, before scrolling; Contact out of the materials column,
next to the Plates eye; plates / eye / Contact hidden for solvers without
plates; no Windows Firewall questions for the Reference engine; why
Reference takes 1:15 to start there; engines recognisable in Task Manager;
the CPU / GPU switch renamed so nobody thinks it speeds up the solvers; no
money spent on GitHub (free minutes ran out).

**Built**
- **Example forms** (`ui/public/examples/forms.json`, 19.6 MB): Guy's nine
  picks, pulled from his app's IndexedDB (copied into a scratch Chrome
  profile) and project files; added to Recent once on a fresh install
  (`simflate.examplesAdded`), below everything saved, labelled "from
  Examples"; deleting one sticks. Form 1 got its board shape rebuilt from
  its outline and a polished finish. Recent keeps **30** (was 50).
- **Snapshots that no longer re-mesh to the same points** (older versions,
  project files) get their smooth mesh from their own saved mesh:
  `bs_adopt_mesh` in the wasm API + worker `adopt` message.
- **Short screens**: `ui/fitColumn.ts` measures the Draft and Inflate tool
  columns: normal → smaller icons → two columns → scroll. Inflate's two
  columns: Finish + Colour beside the drawing, Pattern / Weld / Analyse
  further left.
- **Contact** moved to a button beside the Plates eye (`ContactButton`),
  only with plates; click again returns to the finish. `usesPlates()`: plates,
  eye and Contact hidden for Specified geometric, Reference, Symmetric.
- **Graphics switch** labelled "3D display" (tooltip: the solvers always run
  on the main processor).
- **Windows installer**: perMachine (one admin prompt) + NSIS hooks
  (`src-tauri/windows/hooks.nsh`) adding inbound-block firewall rules for
  mpiexec, hydra proxies and the engine; removed on uninstall.
- **Reference prepared ahead**: `blown_ref::prepare` + desktop
  `reference_prepare` (one at a time, latest wins); the Inflate panel asks
  1.5 s after the piece / settings change while Reference / Symmetric is
  chosen. Starter output kept per model fingerprint in
  `%LOCALAPPDATA%\app.blownsim.v2\reference-prepared` (8 newest); runs copy
  it in. Deck title fixed to "Simflate". CLI `ref-run --prepare`.
- **Engine renamed** "Simflate Reference engine.exe" at unpack (same file;
  SOURCE.md says so); stop-by-name and firewall rule follow.
- Mac app ad-hoc signed (`signingIdentity: "-"`). Versions 1.1.0 → 1.1.1.
- Share folder `D:\Gaia\Projects\Stephen Newby\Simflate 1.1 installers\`:
  Windows installer (1.1.0, built locally — stale now), install notes for
  Windows and Mac, a prompt for Claude Code on the test laptop.

**Found**
- GitHub Actions free minutes used up (34 builds in October, Mac counts
  10×): tagged build v1.1.0 refused. Windows builds locally from now on;
  GitHub only for the Mac, on request.
- Test laptop (HP Omen, i9-12900H, Trend Micro Apex One, company-managed):
  the starter takes ~50 s every run (2 s here) — idle, held by the AV.
  Hence preparing ahead. IT won't add an exclusion; no code signing (cost).
- Intel MPI (2021.14) always listens on 0.0.0.0 (`-localhost`, `-iface`,
  `I_MPI_HYDRA_IFACE`, `-localroot`, port range all tested) → firewall
  prompts; its bootstrap proxy exits, so engines can't be grouped under
  Simflate in Task Manager.
- Engines use ~1 core each (not 2). Pinning (`I_MPI_PIN_DOMAIN=omp`,
  `I_MPI_PIN=0`) made no difference plugged in (75–116 s each, A/B/C × 2); a
  "2.5× faster" first result was the laptop on battery. Engines sit ~25 s
  idle after appearing (start one by one) — not looked into yet.
- Fast here: 1 thread 45 s, 6 threads 15 s (300 mm square, Final) — ~80 %
  parallel. The test laptop reported 1–1.5 cores; unexplained.

**Checked:** Rust tests + type check after every step; fresh-profile
browser test of the examples (all nine appear, each rebuilds its smooth
mesh, deleted one stays gone; screenshots of forms 5 and 8); tool columns
measured at 1000→340 px tall in both modes + screenshots; Contact / plates
toggling scripted; Reference via blown-cli: run 1 prepares + keeps, run 2
skips the starter (same heights frame by frame), background prepare 1.7 s
then the run starts at once, renamed engine runs through mpiexec. Windows
installer 1.1.0 built locally and installed by Guy on the test laptop
(examples OK; firewall prompts and slow start found there).

## Session 20 — 2026-10-26 · Bug and stability sweep, reproducible runs, outline export, Pebble / star

**Guy asked for**: the bug / stability / edge-case sweep from the handoff —
a list of suggested fixes first, nothing that changes solver results without
discussing it. Then: the start-up screen came back a few seconds after
loading; Recent projects wrapping in the File menu; D1–D3 discussed (below);
one-line warnings; sliders closer to the ⓘ icons without cutting labels;
"Clamp whilst inflating" on one line like the thickness switch; a label on
the GPU switch; on the Draft board an export of the selected pieces or
everything as DXF / SVG (DWG asked for), and Ctrl+C that pastes into
Illustrator; a Pebble / star tool from his Star Generator V4 (presets
Pebble, Starfish, Star of David), no explainer text, no scrolling. Next
session: final packaging of the first version.

**The sweep** — a scratch probe (its own crate and target folder, so Guy's
`tauri dev` was never rebuilt under him) ran ~100 awkward outlines and
settings through mesh → solve → finish: 2 mm to 10 m pieces, slivers, needle
stars, duplicate / collinear / NaN points, holes and weld lines touching,
crossing or outside the outline, 0–1000 folds, thickness 0–50, pressure
−5–1000, every solver. No panics, no NaN, no instability. Found:

- *Crash loop* (verified): a damaged project crashed the board, the autosave
  kept it, Reload crashed again for ever. Shapes are now checked wherever
  they come in (project, autosave, paste, form restore; `checkShapes`), with
  a count of any left out; the crash window has **Empty board** (keeps a copy
  of the autosave as `…autosave.v1.before-crash`).
- *Imports* (verified): compact SVG arc flags (`a40 40 0 1180 0`, SVGO /
  Illustrator) gave NaN shapes; mirrored DXF arcs / circles / polylines
  (extrusion 0,0,−1, AutoCAD MIRROR) landed on the wrong side; paper-space
  title blocks and hidden entities came in; older Windows-encoded DXFs
  failed to open on the desktop ("not valid UTF-8"). All fixed; broken
  points are never let onto the board.
- *Saving*: projects and exports write a temp file then swap (a failed save
  no longer truncates the old file); exports reach the desktop as raw bytes
  (a 55 MB OBJ as a JSON number list took ~1 GB of memory).
- *Solver worker*: a WebAssembly trap left its state locked and the next
  Inflate hung on "Meshing"; it now drops the instance and reloads it.
- *Speed*: the "crosses itself" check by sweep — 20 000 points 1.3 s → 3 ms,
  identical answers on 40 000 random cases.
- Small: autosave-full warning; limits on typed sizes (100 m), polygon
  corners (64), seeds; Reference message said "BlownSim"; plates message;
  3D view freed old weld / plate lines; Mac copy failed (now falls back).

**Discussed with Guy** — D1: all pressure raises shared one 600-frame budget
(raising to 80 / 90 / 100 after it ran out did one frame each; stuck at
~75), and a raised run kept the lower pressure's creases, which the saved
settings (final pressure only) can't reproduce. Guy chose reproducibility:
**a new pressure or target height inflates again from flat** (Fast, Steel,
Specified geometric; Reference still retargets upwards); lowering works now.
D2: narrow strips staying flat in Fast / Steel is realistic — left. D3:
Specified geometric builds any height (creative freedom) — a note
"Beyond realistic max height of N mm" (½ × narrowest width) only.

**Built / changed (visible)**
- Start-up screen once per window (sessionStorage; starts logged in
  `simflate.startLog`). Not reproducible outside the desktop window (one
  page load in Chrome, cold and warm) — likely the earlier failed start.
- File menu 320 px, Recent names one line with "…" and the path as tooltip.
- Warnings on one line, detail in tooltips ("Too narrow to show smoothly:
  min 6 mm on X fine").
- Settings label column = the longest label showing in each panel, measured
  on the page (`installLabelColumns`), 89–102 px instead of 112.
- Clamp whilst inflating on one line; **Graphics processor** label.
- **Export outline** (Draft, beside Quick export PNG): selected / all as
  DXF (R12, mm, layers OUTLINE / WELD / CONSTRUCTION, true circles) or SVG
  (mm, groups per line type). **Ctrl+C** = SVG in mm on the clipboard (text
  + image/svg+xml) carrying Simflate's own shapes; DWG: via AutoCAD.
- **Pebble / star** tool (under Polygon, key S) — wizard on pick: presets,
  preview, Points, Size, Inner %, tip / valley rounding, edges Sharp /
  Rounded / Flowing / Wavy, edge curve, Organic + New variation.

**Underneath**: `model/shapes.ts checkShapes`; `io/flatExport.ts`
(`buildSvg`, `buildDxf`, `shapesFromSvg`); `model/star.ts` (outline: V4's
edge control points lay on the chord, so edges now bow along the outward
normal; bow capped at 40 % of the corner's room and 0.6 × the gap to the
nearest edge, tilt scaled by the straight share of the side; rounded
corners are quads aimed where the edge tangents meet); DXF reader wraps
dxf-parser's handlers to keep extrusion; `src-tauri lib.rs` `read_text`
(UTF-8 or Windows-1252), `write_safely`, raw `save_bundle`; clip.rs writes
SVG formats; worker `recover()`.

**Fixed along the way**: Guy's `tauri dev` hit LNK1120 again after a desktop
rebuild — `cargo clean -p blownsim` + rebuild.

**Checked**: probe (no crashes / NaN); headless Chrome in my own profile and
vite cache: crash loop before / after, import cases, export round trips
(DXF and SVG back at exactly 345.70 × 559.86 mm, layers intact), pressure
40 → 80 → 60 each from flat, wizard presets, 960 star settings (4 cross, all
24 points / inner 5 %), panels on every solver; Rust tests for read_text /
write_safely / bundle; Guy: DXF samples, save / open, OBJ export (checked
watertight, 96 006 points, maps present). 39 Rust tests + type check.

---

## Session 19 — 2026-10-26 · Round mode, Fold over, and BlownSim becomes Simflate v1.00

**Guy asked for**: Round mode as agreed (handoff step 3) — first detection,
the tidier panel and the S-folds; then corrected the S: folds should *lie
over on themselves seen from above*, not wander sideways, and with
Randomness only some should, by different amounts and either way; a new app
icon (blue pillow, his picture); labels "Auto Shape Detection", "Clamp whilst
inflating", "Max Height Plates"; rename the app **Simflate**; checks on
packaging (install wizards, no console windows, splash, crash windows); a
start-up screen with the big icon, "Simflate" in bold white, progress and the
step running; publisher Guy Armstrong but not advertised; version tracking
with this as **Simflate v1.00**; installers built and kept ready for testing
on other machines in a later session.

**Built / changed (visible)**
- *Round mode* (Specified geometric): **Auto Shape Detection** row — Auto /
  Round / Corners (Auto's pick in its tooltip). Round: folds spread evenly
  round each closed outline, **Folds** count (round the outline; cut-outs
  and weld lines in proportion) replaces Per side / Longer sides; Corner fade
  hidden. **Fold over**: each fold's floor slides along the edge while its
  ridges stay, so one wall laps over the valley (an S across the fold);
  Randomness: about 3 in 10 not over at full, the rest by their own amount,
  up to half the other way, never past 45 % of the gap to a neighbour.
  **Min bend** (mm): no valley floor tighter than this (shallower valleys;
  new forms 4 mm, older forms 0 so they build as before).
- *Randomness cracks fixed* (any shape): each point took its tuck's random
  width / length from whichever tuck was strongest, so they jumped where one
  handed over to the next — thin dark cracks along the tucks. Now blended
  from fold to fold.
- *New app icon* (Guy's blue pillow) in every size, favicon, desktop shortcut
  (re-pointed to `icons/shortcut-v2.ico`: Windows had cached the old one).
- *Simflate*: window, top bar, installers, messages, export headers. Projects
  save as `.simflate`; `.blownsim` still opens (picker, Recent, drag-drop).
  Desktop shortcut renamed **Simflate**. The app ID `app.blownsim.v2` and
  the storage keys are unchanged (autosave, forms and snapshots live there).
- *Start-up screen*: big icon, "Simflate" in bold white over it, progress bar,
  the step ("Restoring your last project…", "Loading fonts…", "Preparing the
  3D view…"), version at the bottom; at least ~0.9 s, then fades.
- *Crash window*: screen errors (Copy report, Save report, Keep working,
  Reload; fatal ones Reload only) and engine panics (report file in
  `%APPDATA%\app.blownsim.v2\crash-reports`, event to the screen, native
  message box if the main thread is going down).
- *Version 1.0.0* = "Simflate v1.00": start-up screen, top bar tooltip, crash
  reports. Tag `v1.0.0` built the installers (draft release).
- *Installer*: publisher Guy Armstrong (only in Windows' Installed apps),
  wizard icon, per-user install (no admin), no language page.

**Underneath**
- `geometric.rs`: `RoundMode` (settings), `is_round` / `turn`; `weld_edges(…,
  round)`; count `base × len / longest loop`; `folds` table per edge
  `[centre, width, length ×, lean]` + `fold_at` (smoothstep between folds)
  feeds width, length and lean; lean = `A · tuck_w · g` added along the edge
  tangent to both the pillow and pill positions; `bend_cap` from the floor
  curvature (cos² π²/2 … Geometric V). Test `round_mode_fold_over`.
- Settings `roundMode` / `foldOver` / `minBendMm` (UI + Rust, camelCase);
  CLI `--round auto|round|corners --fold-over --min-bend-mm`.
- `SetRow`: a `\n` in the label makes a two-line label.
- `ui/index.html` splash (plain HTML, `window.__splash.step/done`),
  `main.tsx` steps; `ui/src/ui/CrashReport.tsx` (store, global handlers,
  `CrashBoundary`, `CrashWindow`); `src-tauri/src/crash.rs` (panic hook,
  `rfd` with the dialog plugin's own features — default features added 630
  lock lines).
- Version: `package.json` only; `tauri.conf.json` `"version": "../package.json"`;
  `vite.config.ts` sets `VITE_APP_VERSION` (1.00) / `VITE_APP_SEMVER`.
  Workflow: tagged builds attach installers to a draft release
  (softprops/action-gh-release, `contents: write`). `docs/VERSIONS.md`.

**Fixed along the way**
- Guy's `tauri dev` failed with "could not compile blownsim": it rebuilt
  while geometric.rs was mid-edit, then hit LNK1120. `cargo clean -p blownsim`
  + rebuild fixed it.

**Checked**: 39 Rust tests; type check; CLI renders by eye (top view and
35°) — straight, Fold over 50 / 100, Randomness 0.5 / 1 (cracks gone, mixed
lean, no slits); splash and crash window screenshotted in my own preview
(port 1499, headless Chrome); `cargo check -p blownsim`; `vite build` shows
"Simflate v1.00". Installer build: run 40248670076 (tag v1.0.0).

---

## Session 18 — 2026-10-25/26 · Rooms and gardens to render in; materials in three layers

**Guy asked for**: more HDRIs that look like real rooms and nice outdoor
places; two bugs (pits and slots with Tuck taper on a ring; a piece half
sunk in the Render floor); the studio list to reach the Render button; no
Clay; realistic, KeyShot-like finish balls; then — from the Steel Color and
patterned-sheet catalogues — coats over any finish, pressed patterns (bumpy
coloured textures Steve uses), two-tone, powder coat and candy.

**Built / changed (visible)**
- *Render*: 12 new photographed places (CC0 Poly Haven, 2k): **Rooms** —
  Bright room, Country hall, London hall, Sitting room, Cosy room, Atelier,
  Hotel room, Veranda; **Outdoors** — Courtyard garden, Formal garden, Pond
  garden, Park (overcast). Studio list grouped under headings (Studios ·
  Rooms · Outdoors · Yours) and opens down to just above the Render button.
- *Palette* (left): **Finish** — Polished, Mirror, Brushed, Bead-blast as
  rendered metal balls (Loft-lit, wearing the current colour). **Colour** —
  a 3 x 2 grid of squares over the finish: Silver (bare), PVD (stock six
  presets, named and spaced: Gold, Rose gold, Champagne, Bronze, Black,
  Graphite), Iridescent, Heat tint, **Powder** (RAL presets, Gloss, Smooth /
  Fine / Hammertone, Metallic) and **Candy** (tinted glass over the finish,
  Strength). **Pattern** — one ball opening Linen, Dots, Chequer, Dune/5WL,
  6WL, Drops, Rain, Pearl with Size, Depth, Angle, **Pressed in** (negative),
  **Polished tops** (two-tone), **Invert two-tone** and **Colour line**.
  **Weld** — a flat close-up swatch of the seam (rippled bead + heat tint;
  bare seam through PVD-type coats; painted ridge under powder / candy).
  **Analyse** — Zebra and Mesh as rendered balls; Clay removed.
- Patterns, coats and two-tone go into the KeyShot export (colour, ORM and
  normal maps).

**Fixed**
- *Pits and slots with Tuck taper* (Balloon tucks): the blurred tuck
  pattern's running sum left ~-1e-17 where there were no tucks; taper
  raised it to a power -> NaN, and `f64::min` turned NaN into the deepest
  valley. Clamped to 0-1. Test `taper_leaves_the_middle_alone`.
- *Piece half sunk in the Render floor* after double-clicking a form:
  re-opening the same form built a fresh empty geometry with the same
  frame, so the frame effect never refilled it and placement found no
  lowest point. Frame effect now also depends on `meshVersion`.
- Finish balls not following the Powder / Candy colour (missing deps).

**Underneath**
- `viewer/studio.ts`: `place()` builds an HDRI studio; `StudioDef.group`.
  Brightness by eye: Bright room 0.7, Sitting room 0.8, sunny gardens 0.8,
  overcast park 0.3. ~78 MB added to `ui/public/studio/` (`*.hdr binary`).
- `viewer/finishPreview.ts`: one offscreen renderer, R = 18 mm sphere with
  the viewer's own materials, Loft PMREM, cached by look + coat + pattern.
- `viewer/patterns.ts`: `PATTERN_GLSL` (8 height fields, `patNeg`,
  `patPolish` with `patLevel`) and `POWDER_GLSL` (fine noise, hammertone
  Voronoi), shared by the viewer shader, `io/bake.ts` and the balls. Bump is
  screen-space with the slope taken from the field itself (no tangents).
- `viewer/materials.ts`: Look = 4 finishes + analysis; `Coat` = pvd /
  iridescent / heat / powder / candy in `finishOpts` with all pattern and
  powder / candy settings (so projects, autosave, forms, exports keep them);
  `FINISH_SURFACE`; `migrateFinish` (old PVD / Iridescent / Heat looks ->
  Polished + coat; Clay -> Polished). Weld `tigMode` 2 = painted over.
- `io/bake.ts`: finish x coat params, `baseMetal`, pattern + hammertone
  slopes, painted weld ridge, tops, powder fill of fine patterns.

**Checked**: `npm test` (38 Rust + type check); my own preview (port 1499)
with puppeteer — every pattern close up on a geometric triangle, blue Drops
+ polished tops vs Goccia Blu, gold Pearl over Mirror, negative / inverted
two-tone, powder gloss red and hammertone, candy red over Polished and blue
over Brushed + Dune, the palette at 1600x900; a baked export (colour +
normal maps) with a pattern and with powder; old-save migration; CLI ring
with Guy's taper settings (`--finish 1`), zebra + stainless renders.

## Session 17 — 2026-10-25 · Specified geometric grows up; Render gets a geometry position and real shadows

**Guy asked for**: clearer tuck slider names; a Balloon ↔ Geometric tuck
shape and a smooth-edge slider; a true pill (Jo Malone balloons, his
reference photos saved to v1 `Refrence images/Jo Malone/`); tucks in mm,
small thin tucks at the weld, randomness; a finer mesh for this solver with a
warning; a Reset button; arrow keys in number boxes; the camera not
resetting on re-run; V-shaped geometric valleys, stiff corners, no zigzag at
high pull-in; tapered tuck ends; a tuck size lock; then for rendering a way
to stand the piece up (Flat / Wall / Standing → Tilt / Spin), a white-wall
gallery studio, a proper shadow, and a tidier Render panel.

**Built / changed (visible)**
- *Specified geometric → Tucks*: **Side wall** (Pillow ↔ Pill: the sheet
  rolls onto a stadium section, straight up from the weld, round a quarter
  circle onto a crowned top), **Tuck shape** (Balloon rounded and blurred
  into one another ↔ Geometric rounded V), **Tuck width / Tuck length /
  Valley depth in mm** with a 🔗 lock that scales all three, **Tuck taper**
  (narrows to a point, crisp to the tip), **Randomness** + **Random seed**,
  **Edge smooth** (wavy weld ↔ smooth arc), **Edge lift Z**; Per side up to
  40. Older forms convert their shares to mm once, on their outline.
- Mesh for this solver: **Draft / Medium / Fine / X fine** (36 000 points a
  sheet) with a yellow hint when the tucks are too narrow for the mesh.
- Corners stay stiff (no draw-in for 2·√(thickness·side) from each corner);
  no more zigzag seam along the corner bisectors.
- **Reset** (Solver header, beside ⓘ): every setting to its start, solver and
  mesh kept, Undo in the message. **↑ / ↓** in any number box (Shift ×10,
  held repeats and speeds up).
- Camera keeps your view on a re-run. Switch renamed **Material thickness
  geometry at corners**; label column wider.
- *Render tab*: **Geometry position** at the top — presets Flat / Wall /
  Standing, **Tilt** 0–90°, **Spin** (in its own plane), **Show ground (with
  shadow)**, **Softness** (greyed out without the ground). Render only: out
  of Render the piece lies flat with the usual camera; each mode keeps its
  own camera. Wall and Standing are the same place (always on the lowest
  point); the camera follows the piece's middle.
- **Gallery** studio (white gallery wall, as in the hexagon-flower photo).
- Real cast **shadow** from the studio's main light (moves with Light angle /
  height, the piece's actual shape), soft area-light filter: sharp at the
  contact, softer and paler with distance; plus a contact shadow and a soft
  ground disc in the background's colour.
- Render panel: one row per slider, Render button pinned to the bottom, no
  scroll at 1600×900 and 1920×960; Import HDRI as wide as the dropdown;
  the Background colour square sits on its own line under the switch.

**Underneath**
- `geometric.rs`: `section()` arc-length pill blended by `side_wall`;
  per-edge tuck pattern sampled and box-blurred ×3 (σ = 0.35·(1−shape)·width,
  peaks kept); `Here { tuck, wmm, win, len }`; `rand01` (splitmix) per tuck;
  weld wave fades with the tuck's own `g`, the even draw-in with (1−t)²;
  stiff-corner window; bisector band (4 rings) where the sideways shift and
  tuck depth are Jacobi-blended, dome left alone; taper = profile^(1/(1−taper·q))
  + depth held to 70 % of the length. New settings `side_wall, tuck_shape,
  edge_smooth, tuck_width_mm, tuck_length_mm, valley_depth_mm (Option),
  tuck_randomness, tuck_taper`; `MeshQuality::XFine`; CLI flags to match.
- UI: `model/tucks.ts` (legacy → mm, mesh spacing); `PositionControls.tsx`;
  store `position {tilt, spin, floor, softness}` in localStorage; Viewport3D
  puts the piece in a `piece` group, `placePiece` / `frameCamera` /
  `placeSun`; framing memory kept on the scene (a rebuilt scene frames
  itself); per-mode cameras swapped on Render on/off. Shadows: BasicShadowMap,
  a zero-intensity directional light from `keyLight()` (studio's biggest
  panel), ShadowMaterial catcher with its getShadow swapped for a PCSS
  filter (found by its depth-lookup line — the built three.js has no comments).
- `SetRow wide`, `NumField after/step`, `SliderField arrowStep/after`.

**Checked**
- 37 Rust tests, type check, wasm each step. Specified geometric by eye with
  CLI runs rendered by `render_run.py` (pills, crinkles, notches before/after,
  V valleys in zebra, taper 0/60/100, corner close-ups); a converted old form
  matches the old build to 0.001 mm.
- UI in a private preview (port 1499, puppeteer): panel rows, mesh hint,
  X fine 8.7 s in headless Chrome, Reset + Undo, arrow keys, tuck lock maths,
  Flat/Wall/Standing framing (piece centre projected at screen 0,0 through
  re-runs), Render on/off/on cameras restored exactly, shadows at three light
  settings and soft vs crisp, Render panel scroll height = visible height.

---

## Session 16 — 2026-10-25 · The two new solvers: Symmetric and Specified geometric

**Guy asked for**: continue from session 15 and build the two new solvers.

**Built / changed (visible)**
- Solver list → **Symmetric (accurate)** (desktop): Reference on one slice of
  a mirror-symmetric outline. BlownSim finds the mirror lines (triangle 3,
  square 4, leaf 2, heart / L-shape 1; a circle is solved as a quarter),
  meshes one slice, copies it round, and OpenCourant solves the slice alone
  with mirror planes; frames are unfolded to the whole piece. Every corner
  and edge comes out the same. **Waves per edge** slider (0 = off) seeds a
  small regular ripple on every edge before pumping.
- Solver list → **Specified geometric**: the form is built, not solved —
  a dome (Balloon ↔ Geometric = smooth pillow ↔ sharp ridges from the
  corners), edges drawn in between corners to feed it, **Tucks per edge** and
  **Tuck depth**. Instant (25 frames), live on every slider, works in the
  browser too.
- CLI: `run --symmetric`, `--mesh-only`, `--geometric --waves N --wave-depth d`;
  `ref-run --waves N`.

**Underneath**
- `symmetry.rs`: `detect` (rotation test on the outline, mirror-axis sweep +
  golden refine, tolerance 0.5 % of size), `wedge_outline` (half-plane clips,
  points within 0.1 % of a mirror line snapped onto it), `mesh_symmetric`,
  `outline_ring`, `Fold` (exact re-detection from the mesh's own points —
  outline AND interior — wedge cut, `unfold`).
- `reference::deck`: `mirrors` → `*DEFINE_COORDINATE_SYSTEM` (x = plane
  normal) + `*BOUNDARY_SPC_NODE` dofx/dofry/dofrz; centre held in x, y and
  all rotations; `z_seed`; `edge_waves`, `edge_wave_mm` (2t, ≥ 0.3 mm).
- `blown-ref`: `Job.symmetric`, `waves_per_edge`; water ÷ 2n; models under
  2500 points run on one engine copy × 2 threads.
- `geometric.rs` + `Sim.geo` (eases into the form, rebuilds on raise).

**Checked**
- 300 mm square, 0.8 mm, to 60 mm, same symmetric mesh solved whole vs 1/8
  slice: 61.5 vs 61.4 mm, 0.926 vs 0.923 bar, nodes 0.13 mm mean apart
  (95 % 0.51); the slice is exactly symmetric, the whole run 0.17 mm off.
  Slice water ×8 = unfolded volume (2.226 vs 2.228 L) — the open bag's
  volume is right with planes through the origin. OpenCourant reads the skew
  frames (1 warning: non-closed surface).
- Slice timing: 4×2 1.6 min, 1×4 1.5, 1×2 1.2, 1×1 0.8 (engine compute
  11.5 s of it). Guy's 800 mm triangle, 0.19 mm, slider 77, 1/6 slice:
  2.3 min (old whole-piece run 27 min on older settings), one even central
  tuck per edge. With 3 seeded waves: same result — the seed (0.4 mm) doesn't
  override the one-tuck mode at this pressure.
- Geometric square + triangle in the browser preview (own server, port
  1499, closed after): settled, sliders shown. 37 Rust tests, type check, wasm.
**Later in the session (Guy's feedback + photos)**: the Symmetric mesh had
breaks along the mirror lines; study his reference photos (hexagon of
triangles, triangle close-up, square, teabags, square pyramid, stacked
pillows) for the Specified geometric tucks; the Inflate panel must fit a
full-screen desktop with no scrolling. Sizes: triangles ~450 mm a side,
square ~350 mm (but should work at other sizes).
- **Symmetric mesh fix**: mirror lines were meshed as welds (weld rows +
  gap → a strip of odd triangles with long straight lines the sheet folded
  along). Now `triangulate_cut`: cut lines are edges, not welds; the lattice
  runs up to them, lined up through the centre; points on each line sit at
  the lattice's own step (`cut_step`: 1 spacing along row directions, √3
  across). Rectangle and triangle: seamless; the square's 45° line can't
  match a triangular lattice (small irregular spots only).
- **Tucks, rebuilt from the photos**: smooth rounded valleys (cos² across)
  that open at the weld and close inwards (the rise from the weld is
  delayed, not the height scaled — scaling made pits); count on a 300 mm
  side and **Longer sides** (−1…1: how the count follows side length);
  **Width** (1 = they run on into one another); **Length**; **Depth**;
  **Corner fade** (sin(πx)^(3·fade): shallow-deep-deep-shallow); **Edge
  pull-in**; **Edge lift**. 450 mm triangle, 4 per side, fade 0.8: four
  valleys per side, middle two deepest (zebra).
- **Inflate panel**: one row per setting (label + ⓘ hover description +
  slider + number), presets on one line, sections Inflate by / Tucks /
  Smooth mesh / Workshop / More (closed); Workshop and More hidden for
  Reference, Symmetric and Specified geometric. Solver note moved into the
  ⓘ bubble. Measured at 1920 × 960: no scroll for Fast, Steel, Symmetric,
  Specified geometric (was 1065 px of content in 912).

**Then (Guy's screenshots)**: Specified geometric made spikes at triangle
corners and craters at rectangle ends — one tuck per side was as wide as the
side, its valley flattened the dome and the height correction stretched what
was left. Valleys now capped (reach ≤ 0.8 × inscribed radius, depth ≤ a
third of the rise) and the height set on the dome before the tucks.
Symmetric now takes weld lines (clipped into the slice; a weld on a mirror
line becomes a welded mirror edge) and cut-outs (round the centre, or inside
a slice); if the welds are less symmetric than the outline it uses fewer
mirror lines. Flower hexagon (`hexstar`, 900 mm across = 450 mm triangles,
0.8 mm, slider 80) as a 1/12 slice: 3.0 min, six identical cells
(`ref-sym-flower`). Geometric flower (`geo-flower~smooth`): six domed cells,
lens valleys and tucks along the radial welds. GPU switch moved to the 3D
view bar, left of Smooth.

**End of session**: Guy's app failed to start — "LNK1120 unresolved
externals" (a half-written build of the desktop crate) and then "Port 1430
already in use" (the failed start's vite). Fixed with `cargo clean -p
blownsim` + rebuild, and stopping that one vite. Experiment runs cleared;
kept `ref-sym-flower`, `ref-sym-tri(-w3)`, `ref-sym-sq`, `geo-flower`,
`geo-tri450`, the sym mesh runs and the earlier baselines.

- Engine start-up: ~10 s before the first cycle when launched as the app does
  (cause not found; my "Norton" guess was wrong — the bare launches I timed
  were stuck on a missing-DLL dialog because I ran the engine without its PATH).

---

## Session 15 — 2026-10-25 · Clean thickness edge, rounded tips, even TIG pulses

**Guy asked for**: pick up from session 14 (Symmetric and the other new
solver); the thickness at the tips works but the mesh looks jagged where
the cut edge meets the sheet (screenshots); the weld pattern should have
evenly spaced TIG pulses, colours unchanged; a switch for whether the
thickness shows at the edges; the weld fillet should go all the way to the
tip when thickness is on. Then close the session; the two new solvers get
the next one (not started this session).

**Built / changed (visible)**
- Thickness edge no longer jagged: the sawtooth lip along the cut edge is
  gone (the edge is a clean, even band in the Mesh look).
- Tips: the cut edge is rounded (a half-round nose) where the sheets lie
  flat, so the rounded weld carries right round the point. It stands up
  to one sheet thickness proud of the outline there.
- Inflate → Thickness → **Show at the edges** switch (on by default; off =
  thin sheets meeting at a sharp edge). Look only, re-smooths, exports
  follow it. Older projects open with it on.
- TIG pulses evenly spaced (1.6 mm) all the way round, the same crescent
  everywhere, no half pulse where a loop closes, and they fade when zoomed
  far out instead of turning into uneven stripes. Same in baked export maps.

**Underneath**
- `finish.rs` `thicken(t, band)`: Dijkstra distance from the seam; push
  direction = smoothstep blend of ±z → sheet normal across the band;
  per-seam-point horizontal outward (from the seam edges, away from the
  top sheet) and nose radius t · flatness (top / bottom normals' z); rings
  of 6 steps round the nose replace the 2-triangle strip.
- `bs_finish(..., show_thickness)`; worker / simStore / library / App pass
  `thick`; `InflateSettings.showThickness`.
- `tigBand.ts`: `TIG_PITCH`, per-loop `fit` stretch; `materials.ts` and
  `bake.ts` use it.
- `Viewport3D`: `window.__view3d` in dev builds.

**Checked**
- 300 mm triangle, 1.5 mm, fillet 2 (CLI `--finish 1`): triangles folded
  back on a neighbour 3763 → 127 (blend) → 117 (with the nose); the rest
  sit within 15 mm of the corners, inside the solve's own tip pucker.
- Headless Chrome (own profile, Guy's dev server) on Test runs: Mesh and
  Polished close-ups of edge and tip, before / after; a live inflate in the
  browser for the weld pulses with Welds on. The Show-at-the-edges switch
  off was not screenshotted (the headless run timed out first).
- 32 Rust tests, type check, wasm, housekeeping.

## Session 14 — 2026-10-24/25 · Reference faster, SketchUp DAE, small windows, Reference crash fixes, real sheet thickness

**Guy asked for**: carry on from session 13 — Fast and Steel now feel quick,
Reference still slow; COLLADA (.dae) export with a tick box to package
textures on formats that carry them; a polygon check / reduce for SketchUp;
the UI to work in half-screen and small windows; the installer to get the
fast Reference engine; Steel faster only where the result can't change
(2a); then fix three Reference errors in a row ("stopped early",
"unresolved externals" build error, "could not read the model") and make
sure it really runs before handing back; thickness typable down to 0.01 mm;
the flat tips to show real sheet thickness; a Symmetric solver (Reference
engine on 1/6 of a triangle, mirrored) and later a "Specified geometric"
(designed waves) solver, both as new entries in the solver list.

**Built / changed (visible)**
- Reference: Guy's small leaf to 80 mm 3.3 → about 1.8–2.0 min (pumping
  1.5× faster, plus the single-precision engine, ~12 % on a quiet A/B).
- Installer ships the fast Reference engine (single precision, multi-copy)
  in place of the standard one (+3 MB).
- Export → **SketchUp (COLLADA)** `.dae`: mm, Z up, one closed piece, a
  material per part (Sheet top / bottom / TIG weld), baked colour map when
  packaged. Over 150k triangles it asks: reduce to ~100k, or export all.
  Guy opened it in SketchUp 2022: fine.
- **Package textures** tick box (Export tab and File menu, remembered):
  GLB, OBJ and DAE with or without the baked maps (off = plain materials,
  no baking).
- Small / half-screen windows: the right panel never gets pushed off; top
  bar drops the word mark, shortens the project name, goes icon-only;
  bottom bar drops readouts (Volume first … Frame and Height stay); panel
  narrower; tool columns tighter on short windows. Checked 1700 → 800 px.
- Reference errors fixed: (1) "OpenCourant stopped early" — the GPU
  "Restart now" restarted the app mid-run, the old engines kept going and
  clashed with the next run in the same folder; (2) "could not read the
  model" — the app handed OpenCourant its folder as `\\?\D:\…`, which the
  starter can't read (hidden until a clean rebuild made the app use its own
  bundled copy; installs would have hit it). The build error came from me
  stopping a dev session mid-build (cleaned and rebuilt).
- Thickness can be typed down to 0.01 mm (slider stays 0.1–3).
- Real sheet thickness on the smooth mesh and in GLB / OBJ / DAE / STL:
  flat tips show two sheets and a cut edge 2t high instead of a knife edge.
  In the desktop app this only appeared after a second fix (below).

**Underneath**
- `reference::plan`: pumping time ×2/3 (KE/IE 2.5–3.5 %, was 1–1.5 %).
  `blown-ref`: `_sp` starter / engines when present (`BLOWN_REF_SP=0` off);
  one copy can run through the MPI engine; `usable()` instead of requiring
  `engine_win64.exe`; `plain_path()` strips `\\?\`; `stop_all()` kills every
  engine variant, mpiexec and the hydra proxies.
- `scripts/opencourant.mjs` KEEP: `starter_win64_sp.exe` +
  `engine_win64_impi_sp.exe` (pack re-made, 2 pieces).
- src-tauri: `reference_start` joins the previous run's thread, then
  `stop_all()`, then clears folders — inside the run thread, so the window
  never blocks; folders `run-<pid>-<job>`; `RunEvent::Exit` and
  `restart_app` call `stop_all()`; `save_bundle` renames the DAE's texture
  reference too.
- UI: `io/dae.ts`, `io/reduce.ts` (meshoptimizer 1.3.0
  `simplifyWithAttributes`, UV + normal weights), `partsOf` shared with the
  GLB; GLB / OBJ have plain-material paths. Layout: `.app` column
  `minmax(0, 1fr)` (Chrome sized the grid to 2× the widest top-bar group),
  container queries on the bottom bar.
- Finisher step 6 `thicken(t)`; `FinishParams::thickness_mm` from
  `finish_params`. The worker gets a quiet `prepare` (same pieces +
  settings) when Fast / Steel run natively — before, its finisher smoothed
  with the last worker run's settings (stale thickness).
- Steel 2a tried and **reverted**: PARDISO (MKL in OpenCourant's runtime,
  `mkl_pds_lp64_pardiso` from `mkl_intel_thread.2.dll` after
  `mkl_pds_lp64_pardisoinit`) factors the leaf's Final matrix in 66 ms vs
  faer's 551; METIS ordering in faer 294 ms. My own geometric nested
  dissection only cut fill 11 % (METIS 30 %) → no gain (quiet A/B 66–77 s
  both).

**Checked**
- Reference speed A/B on a quiet machine; shapes compared by node distance
  (single vs double precision 0.01 mm mean; faster pump 0.48 mm mean).
  Side-by-side renders misled me — compare numbers / pixels.
- DAE parsed back independently, closed (every edge twice), reduced 16k →
  5k in 27 ms and still closed; Guy: SketchUp imports the full one fine.
- Desktop app driven over CDP: Reference to the target, mid-run mesh
  changes hand over cleanly, closing mid-run leaves no engines; 3 mm
  triangle on native Fast: smooth tip −3.6 / +2.5 mm.
- Headless screenshots at 1700 / 1280 / 960 / 800 px; 32 Rust tests +
  blown-ref path test.

## Session 13 — 2026-10-24 · Torn meshes on Illustrator splines, early settling, player timeline, faster solvers, GPU switch, Illustrator paste scale

**Guy asked for** (testing `Atrium leaves.blownsim`, 13 forms of the leaf
DXFs): why a dropped DXF and the same leaf pasted from Illustrator come in
at different sizes; forms 1, 6 and 9 had broken, spiky meshes and some runs
ended early; many runs settled after a few frames, short of the target, on
all three solvers; after editing a shape in Draft the old piece stayed in
Inflate under the new outline (until Ctrl+R); the orange dashed outline got
huge dashes after rescaling. UI: frame back / forward, explain Play, show
load progress on the timeline for every solver, Mesh (Draft / Medium /
Final) directly under the solver and compact. Then: why the Intel chip
does the work when he has an NVIDIA card — a switch for it (in the top bar,
KeyShot-style Built-in | GPU, greyed on Mac; live switching **wanted
later**); make Reference and Steel faster without losing accuracy (coarse-
mesh-first ruled out: the mesh switch covers that); Polygons in the bottom
bar (far right); a close button on messages; an Illustrator paste switch.

**Built / changed (visible)**
- Imported / pasted curves no longer tear: Form 1 (Fast) used to jitter
  forever and spike on the right edge; now settles in 43 s, clean. Form 9
  (XL, Steel, Final) inflates to 159 mm cleanly. Reference on the leaf now
  runs to the target (it blew up at frame 2).
- Target-height runs keep pumping until they reach the target or full
  pressure (form 13: 54 → 121 mm). A hint says when a target can't be
  reached ("this outline can't rise to 183 mm … stretch limit").
- Back from Draft with a changed shape: Fast / Steel re-inflate at once,
  Reference clears and waits for Inflate.
- Dashed outline sized by the piece (it used its distance from the origin).
- Bottom bar = a player: first / back / replay / forward / newest, ← → keys,
  the track fills as the run goes ("Inflating 62 %", "Reference 40 %") for
  all solvers; Play replays, it no longer pauses the solver. Polygons (mesh
  triangles, both sheets) at the far right.
- Mesh Draft | Medium | Final is one row under Solver.
- Top bar: **Built-in | GPU** (Windows; greyed on Mac). Saves the choice;
  "Restart now" or it applies next start. Checked: draws on the RTX 3070 Ti.
- Edit → **Illustrator pastes: real size | DXF mm (×2.83)**, remembered,
  also switchable from each paste's message (resizes that paste).
- Messages have a close ×.
- Speed (desktop app): Fast ~1.9× (6 cores), Steel 1.3× (identical
  result), Reference engine ~2× (4 copies × 2 threads), the leaf to 80 mm
  4.5 → 3.3 min. The 3D view only redraws when something changes.

**Underneath**
- Mesher: `outline::resample` respaces every weld to the mesh spacing
  (holds corners > 30°, line ends, weld junctions; extra point where a chord
  would cut > 0.1 × spacing off the curve). Illustrator splines came in as
  2604 steps of 0.02 mm → needle triangles (0.017 mm edges beside 1 mm).
- Height mode: not settled while the controller is still raising pressure.
- `solver/par.rs`: constraints greedily coloured (no shared point per
  batch, tiny colours to an in-order spill batch) and stably reordered;
  `parallel` feature: a fixed rayon team broadcasts once per pass, chunks of
  64, spin barrier between batches. Bit-identical on any thread count and
  in WebAssembly. 6 threads default (BLOWN_THREADS). Corner links are
  coloured too (first attempt coloured before they were added).
- Steel: assembly in colour batches + per-item energies summed in order —
  bit-identical to the old code. faer's own threads: +7 % at 6, half speed
  at 20 → left off. Profile: assemble 21 %, factor 32 %, solve 34 %.
- `src-tauri/native.rs`: Fast / Steel run natively, mesh + frames as raw
  bytes over a Channel; finisher stays in the worker; falls back to the
  worker. `gpu.rs`: WebView2 started with `--force_high_performance_gpu`
  (file in %APPDATA%\app.blownsim.v2), keeps other args; in debug builds
  "Restart now" relaunches `Start BlownSim v2.cmd` (a plain restart lost the
  dev server → worker code missing → Reference "Solver crashed").
- `blown-ref`: starter -np 4, `mpiexec -localonly -n 4 engine_win64_impi
  -nt 2`; stop kills all copies by name (ranks aren't mpiexec's children).
- CLI: `--steel`, `--seam`, prints solver ms/frame.

**Checked**
- Guy's own outlines (forms 1, 9, 13, 6) through the CLI; edge-length and
  stretch analysis per frame; zebra/chrome renders.
- Desktop app over a WebView2 debugging port: NVIDIA drawing, worker
  meshes, Reference past Meshing in GPU mode. Native byte layout checked by
  a Rust test + the window's reader in Node.
- Illustrator (COM): its clipboard is the same with rulers in pt or mm;
  DXFs open 2.83× small even at "1 mm = 1 unit"; ratio 2.8346 gives real
  size (pref left at that; Guy reset it by opening via the dialog).
- Reference 1×12 vs 4×2: same height, mean 0.39 mm, folds shift slightly;
  single-copy runs bit-identical. 31 Rust tests + type check.

---

## Session 12 — 2026-10-23 · Pen, Shape builder, paste from Illustrator / Word, Recent projects, Quick export PNG, PVD variation

**Guy asked for:** two more Draft tools — a **pen** to draw any shape, and
an Illustrator-style **shape builder** whose result becomes a fixed outline
like an imported DXF (only width, length, rotate and scale). Basic file
buttons top left (**quick Save**, anything else useful). The lock symbol
off the empty board (only on a selected shape). The top-right Export
button to become **Quick export PNG**: whatever the viewport shows, in
Draft, Inflate or Forms, as an HD PNG. The Render tab's background colour
as a **small swatch** that opens the palette and closes on a pick (the
palette was huge and stayed open). **PVD** variation needs **scale and
position** sliders. **Paste** shapes copied in **Illustrator** or **Word**
straight onto the board (Ctrl+C there, Ctrl+V here). **Recent projects**
in File, suggested like other programs. The palette **reordered**: Import
and Fit on top, then weld line, pen, circle, ellipse, egg, shapes from
fewest corners to most, polygon last, text and shape builder at the bottom.
A **desktop shortcut** to open the app. Asked what SketchUp export exists
(none yet without the SDK) — **COLLADA (.dae) next session**.

**Built / changed (visible)**
- **Pen** (N): *Points* — click = corner, drag = curve (Alt bends one
  side), click the first point = closed outline, Enter / click the last
  point = open weld line, Backspace = undo a point, Shift = 15°, snaps like
  weld lines. *Freehand* — draw; ending near the start closes it, smoothed.
- **Shape builder** (Shift+M): selected outlines (or all) cut into regions;
  hover lights one up; click / drag across = merge, Alt = delete (red).
  Leftover regions become separate pieces (Illustrator behaviour). Result:
  **Built shape**, a fixed outline (kind `path`, like an import).
- Top left: **New / Open / Save** buttons (Save orange when unsaved).
  Edit menu: **Cut / Copy / Paste**. File: **Recent projects** (last 6,
  with when) + Clear; the full exports (KeyShot, OBJ, STEP, STL) moved to
  the bottom of File (also Forms → Export).
- Top right: **Quick export PNG** — 3840 px on the long side; Draft board
  (SVG with styles inlined) or the 3D view drawn at that size.
- **Paste** (Ctrl+V) from Illustrator, Word or BlownSim itself, in the
  middle of the view at real size; several colours/layers → the Line types
  window. Ctrl+C / Ctrl+X copy BlownSim shapes.
- Empty Draft board lists **recent projects** (click to open).
- Render background: small **colour swatch**, compact popover, closes on a
  pick (square released, preset, hex + Enter) or a click elsewhere.
- **PVD**: Variation (even → strong), Variation size, Position across / up.
  The film now shows with Welds on or off (before: only with Welds on).
- Palette reordered as asked; **Select** sits with Import and Fit on top.
- No chain-link lock in the top bar when nothing is selected.
- Desktop shortcut **BlownSim v2** (runs `Start BlownSim v2.cmd`, app icon).

**Underneath**
- `model/pen.ts` (anchors with Bézier handles, flattening, Douglas–Peucker
  + Catmull-Rom freehand smoothing); shape kind `pen`.
- `model/builder.ts` with **polygon-clipping 0.15.7** (new npm dependency):
  regions built incrementally (intersect / difference per shape), slivers
  dropped, merges by union.
- `src-tauri/src/clip.rs` (new Rust dependency **clipboard-win 5.4**,
  Windows only): `clipboard_read` / `clipboard_write`. Word puts
  `image/svg+xml` (96-dpi px) on the clipboard; Illustrator puts its SVG as
  plain text in **points** with no width/height (recognised by its
  "Adobe Illustrator …" / "ADOBE AI3" formats) → given an explicit size in
  pt. BlownSim's own copies are marked text (`BlownSim shapes v1`).
- `read_project` command (Recent list; .blownsim only). `io/recent.ts`:
  paths on desktop, a copy of the project in the browser version.
- `ui/quickPng.ts`; `quickShot` hook in `Viewport3D`; `board.centre` hook
  in `Editor2D` for pasting.
- `FinishOpts` gains `pvdSize / pvdX / pvdY / pvdAmount` (older files and
  forms fill in the defaults).

**Checked:** type check + 29 Rust tests; headless Chrome walkthroughs of
the pen (points and freehand, incl. a loop ending on its start — fixed a
crash there), shape builder (two rectangles → regions → merge), Quick PNG
from Draft and Inflate (3840 px files), the colour swatch closing on a
pick, Recent projects reopening a saved project, own copy/paste. Real
clipboard: copied a shape in **Word** and in **Illustrator** by automation
and read it with the Rust code (ignored test `clip::tests`) — both sized
**70.6 × 42.3 mm** for a 200 × 120 pt shape. Not checked by Claude: Ctrl+V
inside the desktop window itself, the desktop Recent list, the PVD sliders
on an inflated piece (Guy checks those).

**Lesson:** stopping a background `npx vite` leaves node holding port 1430,
so Guy's app couldn't start until it was killed.

---

## Session 11 — 2026-10-23 · Draft / Inflate / Forms, new shapes, textured KeyShot + STEP export, Reference solver in the installer

**Guy asked for:** rename the modes **Draft / Inflate / Forms** (snapshots
are forms; the button reads **Save form**, camera kept; the Forms switch
icon an obvious blown 3D shape). New Draft shapes: **diamond**, **unequal
triangle**, **pill**, **text** (the A icon; a wizard: a few letters, a
warning that more letters mean long runs, a font from the computer, bold,
height in mm; scale by height on the board) and an **egg / ant's body**
shape with a simple wizard. Equal triangles keep width/length; unequal
triangles: **every side and every angle set individually, also after
drawing**. Pill: full outside width, height and radius independently.
Circle: one diameter dimension (not like an ellipse). Tools stay **one
column**. Import/export icons were back to front. **Forms | Render |
Export** as side-by-side tabs (KeyShot style). Export a model **with
textures that opens in KeyShot with similar materials**, and **STEP**.
The **Reference solver must install with the program** — from the copy
we have, never fetched later. Aspect lock as Adobe's **chain link** (two
diagonal links, broken when unlinked), bigger on the canvas, just off the
shape's bottom-right corner with a small gap, and kept in the top bar.

**Built / changed (visible)**
- Top switch **Draft / Inflate / Forms**; Forms icon = a blown square
  (edges drawn in, pinched corners, highlight). "Snapshot" wording → form
  everywhere; **Save form** (camera) button; PNG export renamed PNG image.
- Tools (one column): Select, Weld line, Rectangle, Circle, Ellipse,
  Polygon, **Triangle (R)**, **Diamond (D)**, **Pill (O)**, **Egg (G)**,
  **Text (T)**. R no longer selects the rectangle (M does).
- **Triangle**: Equal sides | Unequal switch (top bar and size box).
  Unequal: AB, BC, CA and ∠A, ∠B, ∠C in the size box (lettered preview)
  and in the top bar when selected; lettered labels on the board (click to
  type). Angle = hinge (both sides at that corner keep their length);
  length = far corner slides along the side; side AB keeps its direction.
- **Diamond** (w × h). **Pill**: W, H and R; corners stay truly round when
  stretched (radius kept in real mm); R label with a leader on the board.
- **Circle**: single Ø dimension; circles and text only scale evenly.
- **Egg / body wizard**: Egg / Peanut / Ant presets, up to four parts
  (length, width, fat-end slider), waist width, live preview.
- **Text wizard**: letters, font family from the computer, Bold (off when
  the font has none), capital height in mm, live outline preview, warning
  for more than one letter; on the board a **Height** box (capitals).
- **Chain link** (Link / Unlink icons) in the top bar and on the board.
- **Forms | Render | Export** tabs; Render tab switches the studio on.
  Import icons = arrow in, Export = arrow out.
- **Exports**: **KeyShot (textured)** `.glb` (real size, metres, Y up;
  parts Sheet top / Sheet bottom / TIG weld; finish + weld baked into
  colour, roughness-metal-occlusion and normal maps, 2K or 4K);
  **OBJ for KeyShot** now with the same maps as PNGs; **STEP for CAD**
  (closed faceted solid, mm, from the solver mesh).
- **Reference solver installs with BlownSim (Windows)**; info bubble says
  so.

**Built underneath**
- `blown_core::text`: font face listing from the name/OS-2 tables only
  (fast over ~600 system fonts) and text outlines (ttf-parser, kerning,
  curves flattened to ~height/1500); Tauri `list_fonts`, `text_outline`;
  wasm `bs_text_outline` + `queryLocalFonts` for the browser preview.
- Shape kinds `triangle`, `scalene` (corners), `diamond`, `pill`,
  `body` (parts), `text` (contours + font info); `model/body.ts`
  (egg profile with a shifted widest point, parts blended with a smooth
  max and Gaussian waists), `model/triangle.ts`.
- `io/bake.ts`: UV-space baking of the viewer's weld/finish recipe (bead
  height normals from exact one-texel offsets of the interpolated weld
  distances; 8-texel edge dilation); `io/keyshot.ts` (GLTFExporter with
  tangents); `io/step.ts` (AP214 faceted_brep: FACE_SURFACE on PLANE with
  POLY_LOOP per triangle); `ui/exports.ts` shared by menu and tab.
- Desktop `save_bundle` keeps each file's own suffix (several PNGs) and
  fixes references in .obj/.mtl when renamed.
- `scripts/opencourant.mjs pack | unpack`; `vendor/opencourant/` (2
  pieces, manifest of SHA-256 per piece and per file, LICENSE.md AGPL
  text, SOURCE.md); `src-tauri/tauri.windows.conf.json` (unpack before
  build, resources → `opencourant/`); app looks in its resource folder
  first (`blown_ref::install_dir_with`).
- Housekeeping: studio HDRIs and solver pieces are allowed large files.

**Reference runs finished (not yet compared):** `ref-tri-imp05` (Guy's
triangle, 0.5 mm unevenness, 37 frames) and `ref-leafm-imp05` (leaf to
80 mm, 11 min; **peak plastic strain 180 %** at the notch vs 98 % flat).

**Checked:** 29 Rust tests (2 new: letter A outline + hole at 100 mm,
Arial Bold face info), type check, wasm, CLI and desktop builds; every
UI change looked at in the browser (egg/ant wizard, text BOA in Arial
Bold with holes → 5 pieces / 4 cut-outs, height 300→150 scales evenly,
unequal triangle edits and rotation, pill radius independent, circle Ø,
chain link both places, tabs). GLB: Khronos glTF validator 0 errors, and
loaded back in a separate three.js scene the bead ripples and colour
bands sit on the seam. STEP: read as one solid by OpenCascade
(occt-import-js) on a closed test solid. Windows installer built locally
(114 MB) and a reference run from the bundled copy succeeded. **Not
checked:** opening the GLB/OBJ in KeyShot and the STEP in Guy's CAD;
installing the installer; inflating the new shapes (browser extension
dropped at that moment).

---

## Session 10 — 2026-10-22 · Reference solver in the app, uneven sheets, snapshots per file, panel polish

**Guy asked for:** connect the Reference solver in the app and run a square,
his triangle and the leaves through it; say when Claude is idle so UI work
can run alongside; then (finding the snapshots disappointing) try sheet
unevenness. UI: a big, prominent Solver picker with an info button and a
speech bubble saying what the solver is and who made it; settings the
solver doesn't use **hidden**, not greyed; descriptions on one line, no
"experimental", no Weld fillet description; the ⓘ centred; Pressure /
Target height switch must not move the panel; snapshots belong to their
file with a finite Recent list (a count, not an age), and two **distinct**
reuse actions (settings only vs shape + settings, with protection for
unsaved work); snapshots open in their own finish; smaller cards (picture
on the right of a black screen, words left, buttons always shown); the
Snapshot button next to Re-run; timeline numbers must not jump. Asked why
his good Steel triangle no longer appears. He overwrote his test project by
accident and asked for it back and for a check that stops it happening.

**Built / changed (visible)**
- **Solver → Reference** (desktop app): meshes the piece, runs OpenCourant
  offline (KIT's die-less hydroforming recipe), frames stream into the
  timeline with the real water pressure in bar, stops itself at the target
  pressure or height; progress bar with the engine's time estimate; Stop
  keeps the frames; play/pause replays frames instead of stopping the run;
  scrubbed-back frames are smoothed while it runs; presets and setting
  changes don't start it by themselves.
- **Solver picker**: full width, 16 px bold, at the top; **ⓘ** opens a
  speech bubble per solver (Reference: OpenCourant / OpenRadioss lineage,
  AGPL, KIT Metzger & Ummenhofer) with links that open in the browser.
- Inflate panel: settings the solver doesn't use are hidden; Target height
  is a slider row like Pressure (nothing moves when switching); shorter
  one-line descriptions; **Snapshot** button beside Inflate / Re-run.
- Timeline readings in fixed slots with even-width digits; one width for
  the status label.
- **Snapshots**: *This file* (saved inside the `.blownsim`, ~0.5 MB each,
  smooth mesh rebuilt on opening) and *Recent* (last 50 from any file,
  labelled with their file). **Apply settings** vs **Restore shape +
  settings** (asks Save first / Replace / Cancel when unsaved; Ctrl+Z
  undoes). Each snapshot keeps and restores its finish. Compact cards.
- **Saving**: the first Save of each app session asks where (dialog in the
  file's folder; Windows asks before replacing). Guy's lost test triangle
  restored as `Test Project files/Triangle 0.19 mm Rev A.blownsim` (v1
  folder) from the copy read at session start.

**Built underneath**
- `blown_core::reference`: model writer (byte-identical to
  `reference/kit_deck.py`), VTK frame reader, airbag pressure reader for
  `modelT01` (big-endian Fortran records), run plan, slider ↔ bar mapping,
  smooth random sheet waviness (`imperfection_mm`, `seed`; default flat).
- New crate `crates/blown-ref`: the run loop shared by the app and the CLI
  (starter, engine, frame conversion, stop at target, progress).
- `src-tauri`: `reference_check / start / stop / retarget`, `open_url`;
  save dialog takes a folder.
- CLI: `ref-run` (same path as the app; `--root`, `--imperfection`,
  `--seed`, `--height`, `--pressure`), `ref-deck`, `ref-water`.
- Snapshots: Recent / This-file flags in IndexedDB, base64 packing into
  project files, a second solver worker rebuilds smooth meshes.
- Leaf DXF splines → `samples/leaves/json/*.json` outlines.

**Results (TUNING_LOG)**
- Square 300 mm, 0.8 mm: draws in, corners pinch, folds fan from corners;
  no mid-side tucks while the sheets are perfectly flat. **0.5 mm
  unevenness**: mid-side V-tucks like Guy's photo (two sides with seed 1,
  one with seed 2). 1 mm: too lumpy.
- Guy's triangle (693 mm, 0.19 mm): a deep mid-side V-tuck and even edge
  waves; slider 77 over-blows it (228 mm). Leaf: smooth with a pinched
  notch; 98 % strain at the notch (to check).
- Steel solver triangle proven unchanged since session 9 (positions equal
  to 0.00002 mm): Guy's good look is a passing stage (frames 50-70).
- Running three reference runs at once is ~8× slower each: one at a time.

**Checked:** 27 Rust tests, type check, wasm and CLI builds; Rust deck
diffed against the Python one; every UI change looked at in the browser
preview (bubble, hidden settings, steady timeline, snapshot round trip
through a project file, smooth rebuild, finish restore, restore dialog).
The Reference button itself has not been clicked in the desktop window
(Claude can't); its pipeline was run end to end through `blown-cli ref-run`.

---

## Session 9 — 2026-10-22 · Why the pillow won't fold, the reference solver, solver list, compact panel

**Guy asked for:** pick up from the handoff and keep improving squares and
triangles (organic shapes are fine). Sent two screenshots of his best
triangle (Steel solver, seam 50, pressure 74, plates on) and then the project
file (`Test Project files/Untitled Rev A.blownsim` in the v1 folder: 693 mm
triangle, 0.19 mm, Balloon 1, pressure 77, clamp on), which he had **paused
mid-inflation**. Asked for a full analysis of the reference triangles (even
waves of X per side), research, working backwards from the shape, before
building; then "go ahead" with buckling-mode seeding (also expecting it to
help the Jo Malone balloons: many regular fluid waves, waves before buckles).
Suggested modelling a reference triangle in CAD and flattening it (logged).
Sent a research brief (Rev B: KIT "Die-Less Hydroforming", regime map, exact
benchmarks, two-scale method, self-diagnostics) and asked to replicate the
most accurate solver; asked for a **solver drop-down** to compare solvers and
use the slow accurate one when needed; verified OpenCourant himself (Norton
clean) and added a permission rule so Claude can run it. UI: Solver at the
very top, less scrolling, smaller/briefer descriptions, no padding under
Plates; **every slider with its value box on the same row** and min/max
under the bar.

**Found (details: docs/TRIANGLE_ANALYSIS.md, docs/REFERENCE_SOLVER.md, TUNING_LOG)**
- Guy's tucked triangle = a moment during a fast rise after the clamp let go
  (frame ~70: 125 mm, 7 % stretch); it later stretches to 194 mm / 39 %.
  The app's slider path doesn't matter on the Steel solver (`--stages`).
- Buckling-mode seeding built and working, but the smooth pillow is a
  **stable** equilibrium in our model under every setting tried (thin
  balloon, 304 hardening, hard temper, compressive yield, stretch capped at
  1 %, plastic tangent). The squeezed band is only ~10 mm wide.
- **Root cause (the brief's exact benchmarks):** the Mylar circle fails on
  both solvers (R/R0 0.96–0.99 vs 0.763; H/R 0.18–0.42 vs 1.198); the
  teabag square holds 0.17–0.20·side³ vs 0.2055. A real sheet is stiff
  pulled and free squeezed, so its rim crimps ~24 % shorter; our weld can't
  shorten and our sheet resists squeezing, so the edge never draws in.
  Free-in-compression moves the circle to 0.886 / 0.81.
- The mesh bending floor makes thin sheets bend like 0.45–1.5 mm: balloon
  waves can't form until the weld band is meshed finer.

**Built / changed (visible)**
- Inflate panel: **Solver** drop-down at the top — Fast (classic) / Steel
  (experimental) / Reference (accurate, slow; listed, not yet selectable).
  Old files with the Steel switch open on Steel.
- Panel compacted; one-line 11 px descriptions; no gap under heading-only
  rows. **SliderField** everywhere (Inflate panel, Brushed / Heat-tint
  flyouts, Render): bar + typed value on one row, ends under the bar.

**Built underneath**
- Steel solver (all default off): `mode_seed`, `mode_seed_at`, `mode_count`,
  `mode_iterations`, `mode_check_frames` (full-Hessian subspace inverse
  iteration, whole-body + inflate moves projected out, seeds only unstable
  shapes; `BLOWN_MODES` env prints/dumps); `compressive_yield`;
  `plastic_tangent`; `youngs_over_yield` now tunable.
- CLI `--stages 40,55,66,74`. Scripts: `edge_excess.py`, `edge_strain.py`,
  `show_modes.py`, `benchmarks.py` (area ratio, Mylar, teabag),
  `render_run.py run@frame`.
- **Reference solver:** OpenCourant (community continuation of OpenRadioss,
  AGPL) at `C:\Users\guyke\OpenCourant`, SHA-256 checked. `reference/`:
  `kit_deck.py` (KIT recipe as LS-DYNA keywords from any BlownSim mesh: two
  sheets merged at the weld, real thickness, 304 curve, self-contact, water
  pumped in via AIRBAG_LINEAR_FLUID, mass scaling), `run_ref.cmd`,
  `to_run.py` (results back into `runs/`). Proof-of-life plate: normal
  termination. KIT ring (Ø350/Ø35, 0.8 mm, `ref/ring-0`): reads clean,
  quasi-static (kinetic 0.2 % of internal); ~80 % done at wrap-up.

**Checked:** 25 Rust tests, type check, wasm, CLI build; screenshots of the
panel, solver list and heat-tint flyout in the running app.

---

## Session 8 — 2026-10-22 · Steel solver, seam hinge, Ridges, renders merged

**Guy asked for:** check the encoding-fix installer build (green); save
GitHub Actions minutes; fast runs as well as accurate ones; merge the
parallel chat's render-image work and run the app; a cleaner font in number
fields; triangle tips to inflate a little further toward the point; back up
the solver (leaves crease well) and keep at the Geometric look on squares
and triangles (leaves are fine); one variable at a time. His physics input:
real stainless barely stretches and can't squash; the shrinking perimeter
zig-zags the weld; a TIG seam resists opening like a book and is stiffer;
a seam welded all round two stacked sheets **cannot** shrink; most pieces
inflate smoothly, some pop. Chose: ridge sharpening in the finisher first,
then a new solver core.

**Built / changed (visible)**
- Snapshots → **Render image** merged from branch `renders` (studios, HDRI
  import, light sliders, tiled supersampled render). CLAUDE.md conflict kept
  v2's.
- **Inter** font bundled (`@fontsource-variable/inter`) for all text and
  number fields; even-width digits.
- Triangle tips: `corner_reach` 0.4 → 0.25 (lift starts ~4 mm nearer the tip).
- Inflate panel, all default off: **Ridges** (finisher gathers long soft folds
  onto crisp lines with flat facets), **Steel solver** (experimental core B),
  **Seam stiffness** (experimental seam hinge; the seam may also move up/down).
- Guy's leaf DXFs in `samples/leaves/`.
- Right panel 300 → 340 px; the Inflate / Re-run / Stop button is pinned to the
  bottom of the panel (sticky), so it never needs scrolling to (Guy).

**Underneath**
- CI: installers build **on request only** (`gh workflow run build.yml --ref
  v2-thickness`, or a `v*` tag); `concurrency` cancels superseded runs.
- **Core B** (`crates/blown-core/src/solver/statics.rs`, `--tune core=1`):
  quasi-static projected Newton per frame with a sparse Cholesky (faer 0.24),
  symbolic analysis kept for the run, factorisation reused for up to 5
  frames (refreshed when a stale one gives a short step). Plastic set from
  the exact equilibrium forces. Circle 200: 5.2 s (XPBD 6.7 s); stable on
  Final. Runs in the app's WebAssembly (no clock calls in the solver path —
  `std::time` panics there).
- Seam hinge (`seam_hinge`, `seam_hinge_yield`): before this the top and
  bottom sheets met at a **free hinge**. Gives the real welded-edge line and
  removes the rim crinkle.
- Many experiment knobs, all default off, each written up in TUNING_LOG:
  `weld_passes`, `weld_kink_yield`, `weld_seed`, `stretch_hardening` (304
  curve), `squash_limit` (rejected), `warm_start` (compression only is
  stable; tension/bend unstable), `fold_moment_real`, `static_kick`,
  `weld_shrink` (rejected as physics by Guy).
- Backups: tags `backup/solver-s8-leaf-crease`,
  `backup/solver-s8-before-stainless`, `backup/solver-s8-before-core-b`.

**Findings** (TUNING_LOG has the numbers)
- The XPBD core is ~25× softer in-plane than the steel it is given (λ
  restarts each substep, one pass): the rim squashed 2–7 % instead of
  buckling. Core B fixes that (−0.1 %), but even with real steel stiffness,
  real 1 mm bending, the seam hinge and a free seam, squares and triangles
  stay smooth pillows; above yield they stretch 12–20 % into a dome.
- Big folds appeared only with an artificially shortened seam — not
  physical, but it shows tucks need more edge metal than its path allows.

**Checked:** 25 Rust tests + type check every push; wasm build; core B run
headless in Node through the wasm (square 300 Draft, 9 s); renders of every
experiment (scripts/render_run.py), zebra side views; app launched on Guy's
laptop with the merged render work.

---

## Session 7 — 2026-10-21 · Clamp switch, stiffer in-plane solve

**Guy asked for:** Crease hold as whichever form gives the best results →
an on/off **Clamp while inflating** switch (folds set only once full); carry on
tuning.

**Built / changed**
- Inflate panel: *Clamp while inflating* switch (independent of presets;
  shown as "Clamped" on snapshots). Sends `creaseHold` 1000 = release once
  settled.
- Solver: new `stretch_passes` (extra in-plane passes only); defaults now
  `stretch_passes` 1 and `compression_factor` 1 — the rim folds instead of
  squashing; ~1.5× the time per frame. Creases up 1.5–4× across shapes; more
  stretch as a side effect. Full numbers in `TUNING_LOG.md`.
- Plates test threshold relaxed (contact 0.2 → 0.12).

**Checked:** 25 tests + type check; wasm rebuilt; zebra renders of Lyrae
XS/XL and the square.

---

## Session 6 — 2026-10-21 · Presets, real weld fillet, then v2 (thickness)

**Guy asked for:** presets in two rows; Weld fillet moved to Materials, then
back to Inflate once it became real geometry; plates independent of presets;
drop One-sided (and Pill); a preset title that turns to Custom when edited;
fillet must never change the boundary. Then: a real sheet thickness driving
look, rounded rim and drawn thickness — as a separate v2 so v1 isn't lost.

**v1 (branch main, tag v1-character)**
- Presets: Balloon, Pillow, Geometric, Soap film + a Custom chip; title shows
  "Preset · name" / Custom; only pressure, character, inflate-by, soap and
  bottom stiffness count as edits; presets never touch plates; Plates on fills
  in a gap of 20 % of the narrowest width. Preset remembered across reloads.
- Weld fillet is real geometry in the finisher (into smooth mesh + OBJ/STL).
  First version (rolling ball inside the wedge) ate sharp tips; rebuilt so the
  weld never moves and the sheets roll round to meet it (adds metal only),
  fading out near sharp corners and weld junctions.
- Fixed: blotchy shading on internal weld lines (seam normal sharing was also
  applied to back-to-back sheets). Lesson: `npm run wasm` after Rust changes
  before saying it's in Guy's app (it wasn't, once).

**v2 (sibling folder, branch v2-thickness)** — see `docs/TUNING_LOG.md`
- Thickness 0.1–3 mm replaces Character's hidden thickness; Balloon ↔
  Geometric works as temper. Pressure means "full" per sheet strength at any
  thickness (v1's scaling left Geometric 13× short of yielding — a shallow
  lens).
- Crease hold (CLI): folds can't set until the hold pressure / until settled —
  the static stand-in for the real temporary clamp. Found that all our creases
  are folds set on the way up.
- Tried and rejected: sheet (von Mises) flow, tension-weakened hinges,
  compression stiffness, bending floor, free seam, stretch cap — logged.
- Reference images read; Lyrae XS/XL traced to outlines at real size; crease
  numbers script and a browser-free renderer.
- Open: our pieces are too smooth vs the Geometric references; testing more
  solver passes at the end of the session.

## Session 5 — 2026-10-21 · Stiff corners, crumple bug, Target height

**Guy asked for:** (from four screenshots of a blue triangle) start the
corner fix — acute tips pulled in to needles and spiked up; rename Height to
**Target height** (it lands close, not exactly — that's fine); hunt the bug
where a Final mesh suddenly wrinkled up badly on one side. Ripples and
geometric character left for next session (one change at a time).

**Built / fixed**
- **Stiff welded corners**: tips under 100° tie their seams together across
  the corner (fading with distance and with how sharp the corner is). 300 mm
  triangle, Final: 20 mm from the tip the width kept went 71–87 % → 100 %, and
  the height there 5 mm → 1 mm. New test `sharp_welded_tips_keep_their_shape`.
- **Crumple bug**: found with a probe — on Final meshes thousands of links
  "yielded" in the first 2–3 frames while the sheet was still flat (worst
  17 %), whatever the pressure. Cause: the seeded starting bump stepped up
  from the weld, and the snap rang; plasticity read the ringing as yielding,
  and the extra metal crumpled later (badly in height mode, which lowers
  pressure to brake). Fix: starting bump fades to zero near welds + extra
  damping for the first 12 frames. Final triangle stretch 18 % → 3.5 %;
  Target height 20 → 20.0 mm with no crumple. Draft suite unchanged (±0.7 mm).
- **Target height** label (Inflate by switch, field, toast).
- CLI: `BS_CORNERS=1` prints how each sharp corner held up.

**Checked**: 24 Rust tests + type check; triangle Final with/without stiff
corners side by side in the browser (runs `tri-corner`, `tri-nocorner`,
`tri-h20` kept for Guy); suite heights before/after.

---

## Session 4 — 2026-10-21 · Line types, the TIG weld look, finishes, inflation control

**Guy asked for:** a way to tell weld lines from outlines in imported DXFs
(by layer or colour, no colours brought in, a simple assign step, plus tools to
re-type or delete individual lines); Construction = a weld switched off; a
**Weld** switch in the materials that shows unpassivated TIG welds (heat-tint
rainbow) on bare stainless and a bare polished seam on PVD / iridescent / heat
tint, matched to his reference photos (narrower; its own roughness; more
detail, shimmer, ripples; a glinting fillet at the seam); brushed direction +
grain size and heat-tint pattern size / position; fixes for brushed showing
polygons and dimples; a dynamic Creases view; align tools; File / Edit / undo
at the top left; pressure that sets *how much* it inflates and a height target
that is respected. Discussed (not built): acute corners over-deforming.

**Built**
- **Line types**: every line is Outline / Weld line / Construction. DXF/SVG
  lines keep their layer + colour; a multi-layer import opens a **Line types**
  window (swatch, Outline / Weld line / Construction / Leave out, live weld
  check, remembers choices, guesses from layer names). Closed weld loops quilt
  instead of cutting holes. Shapes panel: three-way switch, Line types…, Same
  layer; Shift+double-click, box-select inside an outline, Delete.
- **Weld look** (Welds on/off in the materials palette): bead with crescent
  TIG ripples, thin dark line, narrow blue→magenta→gold line, straw halo with a
  wandering width; thin-film shimmer; own roughness (dull bead, hazy oxide);
  rounded fillet glint at the seam (Weld fillet radius). Coated finishes get a
  bare polished seam. Internal laser welds stay clean.
- **Finishes**: Brushed direction + grain size (smooth tangents, low-contrast
  grain, moderate anisotropy); Heat tint pattern size / position / colour range.
- **Creases view** scales to each piece's own range; snapshots keep crease data.
- **Align** buttons (2+ shapes). **Top bar**: File · Edit · undo/redo at the
  top left, Export at the right. Size dialogs no longer spill the unit outside.
- **Inflation**: pressure slider on a curve (spreads 0–100 from a shallow bulge
  to full); height mode is a rise-speed controller that brakes on target.

**Underneath**
- Mesher test for closed weld loops; chain joining per layer/colour with
  straightest-continuation at junctions.
- Points carry `tig` (distance to outline/hole weld) and `tigS` (along it).
- Solver: `steer_height` controller (`height_approach/max_rate/gain`);
  `pressure_curve` = 3; old settings upgraded on load (`pressureCurve`).

**Checked**: 23 Rust tests + type check; import samples (by layer, colour,
one layer, SVG) in the browser; weld look zoomed in repeatedly (probes found the
fingerprint rings = over-curved crescents); brushed A/B by toggling parts;
Creases live + old snapshot; CLI pressure curve (P20 12 mm … P100 145 mm, P77 =
old P45) and height targets (20→19.6, 60→61, 110→110; circle/L/surfboard within
0.5 mm; app 20→19.5). Not checked: desktop Save/Open dialogs (still).

---

## Session 3 — 2026-10-21 · Quilting welds, edge ripples, project files

**Guy asked for:** the triangular "flower" panel's ripples along every weld
(reference photo) and the Jo Malone pill's rim pleats; a proper-size custom
PVD colour square; iridescent as a beetle's two-tone green ↔ blue shimmer;
Creases view that adapts so the main crease shows on gently creased pieces;
more contrast and a darker background for Mesh; a pressure-gauge icon for
Inflate; shape sidebar the same width as the materials one, bigger icons with
words; how projects are saved (Save / Save as, file type). Mid-session he
added: **weld lines in Shape mode** (laser-welded seams to quilt a piece) that
snap to points/lines, with imported lines switchable to *construction* like
SolidWorks; asked whether sheet thickness should be a slider; and suggested
making the welds proper sides of the mesh rather than letting triangles sit
across them — which turned out to be the key fix for smooth creases.

**Built**
- **Weld line tool** (W): drag a straight weld; snaps to corners, centres,
  edge middles and edges (Shift = 15° steps). Weld lines inside a shape quilt
  it; crossing welds are joined where they cross. **Weld / Construction**
  switch in the Shapes panel for any shape or line; construction is dashed grey
  and ignored when inflating. **Imports become a group** of one shape per line
  or loop: click selects the group, double-click picks one line.
- **Project files `.blownsim`** (JSON: drawing, settings, look and colours).
  File menu: New, Open, Save, Save as, **Save as next revision** (Rev A → B …),
  Import DXF/SVG. Ctrl+N / O / S / Shift+S / I. Project name + Rev and an
  unsaved dot in the top bar. Native dialogs in the desktop app; download /
  file picker in the browser.
- **Looks**: iridescent is now a **two-tone beetle shimmer** (face-on colour →
  glancing colour, both pickable, 4 presets); a **colour flyout** with a large
  saturation/brightness square, hue strip, hex box and presets (PVD and
  iridescent); **Creases** scales to each piece's strongest folds (98th
  percentile) and runs hot to white; **Mesh** on pure black with bright lines.
- Shape sidebar 88 px with labelled 22 px icons (Draw / View groups); Inflate
  icon is a pressure gauge.
- **Edge ripples** slider (Inflate panel) and Character now reads "behaves like
  ≈ X mm sheet at this size".

**Physics / mesh / finisher**
- **Mesher bug fixed**: the pass that splits edges joining two weld points kept
  halving along slightly-off straight welds → fans of 0.8 mm needle triangles
  that tore (plain 600 mm hexagon blew out to the 40 % cap). Interior points
  now on an even jittered lattice; the refiner may not chop weld edges.
- **Clean row of triangles along every weld** (Guy's suggestion): each weld
  segment gets a point standing over its middle, both sides of a weld line.
  Removed the one-triangle "teeth" beside seams; creases into welds are smooth.
- **Weld joins**: crossing welds and seam ends touching the outline become
  shared corners before spacing (no slivers at junctions; quilt 7.6 % stretch).
- **Weld straightness** (solver): weld points resist kinking sideways (a seam
  is a doubled strip). Welded hexagon: 40 % runaway → 9–12 %.
- **Finisher**: extra smoothing in the band beside welds; **edge ripples**
  layer — pleats where the solve shows the metal squeezed along a weld,
  amplitude from the spare length ((πA/λ)²), spacing 3·√(R·t) from sheet
  thickness, zero at the weld, gone within ~1 wavelength, faded at junctions.
  Fold edges touching a weld point are not kept sharp.

**Checked**: 22 Rust tests + type check; suite (square 8.8 %, surfboards,
plates fine; circle and L-shape each have one small hot spot at 40 %, as
before); hexstar and quilt test shapes viewed by eye in polished / mesh /
iridescent / creases; weld tool, snapping, Weld/Construction, File menu and
looks exercised in the browser. Not yet clicked through: the desktop Save /
Open dialogs (compiled, not hand-tested).

---

## Session 2 — 2026-10-21 · Look, snapshots, and truer creases

**Guy asked for:** icons + animation on the mode switch; materials down the
left side with room to grow, a mesh (polygon) view, iridescent, PVD with a
colour picker; a fix for jagged polygons even with Smooth; study real inflated
stainless (Full Blown residential/sculpture pages + image search) and make the
presets behave like it; Fixed outline gave too little height; creases seemed to
follow the mesh lines; a 3-step mesh setting; a snapshot button with snapshots
collected in the third tab.

**Built**
- Mode switch Shape / Inflate / Snapshots with Lucide icons and a sliding,
  glowing highlight; snapshot count badge.
- Left **look palette** in the 3D views. Finishes: polished, mirror, brushed,
  bead-blast, PVD (6 presets + custom colour), iridescent (oil-slick), heat tint
  (straw → bronze → purple → blue, oxide-film range). Analyse: zebra, height,
  creases, contact, **mesh** wireframe, clay. Film-thickness noise map so
  iridescent colours swirl (seamless, low frequency).
- **Snapshots**: camera button / `S` saves the piece as on screen (smooth mesh
  if ready) with a thumbnail; Snapshots tab with cards, rename, delete, reuse
  settings; stored in IndexedDB; export works on the open snapshot; the live
  inflation is never disturbed (viewport now takes its data as props).
  CLI test runs moved under "Test runs" in that tab.
- **Mesh: Draft / Medium / Final** (Medium default; Final subdivides twice).
- Autosave now also keeps look, PVD colour and Smooth.

**Physics / finisher**
- **Fixed outline redone**: the piece inflates freely, then a harmonic in-plane
  warp maps the weld onto the drawn outline → full height and natural creases
  (300 mm square: 121 mm, same as free). Pinning was what starved the height.
- Bending stiffness floored to the mesh size (folds span several triangles)
  while the **plastic fold moment stays physical** → shape no longer depends
  on mesh density.
- Finisher **pre-smooths the coarse mesh** before subdividing, protecting very
  sharp folds; creases smoothed along their length; weld stays on its plane.
  This is what removed the jaggedness under Smooth.
- Pillow preset lowered (P45) to match photo proportions.
- CLI: `--medium`, `--finish N`, `--pre-smooth`, `--crease-angle`.

**Research notes** (Full Blown photos): creases are few, long and coherent
with crisp ridges; pillows ≈ 0.2–0.35 × short side; corners pinch into
star/fish-mouth folds; long edges ripple; Soft Seat = Geometric reference.

**Checked:** 21 Rust tests; type check; visual A/B of finisher and fold floor
in zebra; live inflate → settle → smooth → snapshot in the browser; looks
screenshotted.

---

## Session 1 — 2026-10-21 · First build (Phase 0 + most of Phase 1)

**Guy asked for:** start from the Rev F handoff, work autonomously, install
everything; near-black UI with light linework and a zebra view; Illustrator-
style primitives (circle, ellipse, rectangle, polygon by drag or typed size,
typed corner count); width/length dimensions from the furthest points, always
horizontal/vertical, typed sizes scale the shape (also for imports); Lucide
icons; an option to fix the outline.

**Installed:** VS 2022 Build Tools (C++), Rust stable + wasm32 target, Node 22
via nvm (alongside 18). Private GitHub repo + CI (Windows + Mac installers).

**Built**
- Rust core: CDT meshing with weld detection, sliver/duplicate clean-up, two
  sheets sharing weld points (watertight); XPBD solver (stretch with yield and
  strain cap, dihedral bending with plastic hinges, pressure, plates with
  friction, seeded imperfection); exporters (OBJ/MTL, STL); 16→21 tests.
- CLI with frame output and the Phase 0 suite; WASM bridge; worker streaming.
- UI: 2D board (primitives, click-to-type dialogs, handles, rotate knob,
  marquee, undo/redo, nudge, lock proportions, editable dimensions), DXF/SVG
  import (bulges, arcs, splines, blocks, SVG paths/arcs), weld check, presets,
  pressure/height, character, plates, timeline, OBJ/STL/PNG export, autosave.
- Finisher v1 (Loop subdivision + Taubin), Smooth toggle, viewer finishes.
- Tauri desktop shell with native Save-as, app icon, double-click launchers.
- Docs: README, HOW_TO_TEST, PRIOR_ART, SKETCHUP_SDK.

**Key fixes:** plasticity moved from apparent strain to solver force
(results were time-step dependent); rotated outlines produced slivers/NaN;
dimension box lost focus on open.
