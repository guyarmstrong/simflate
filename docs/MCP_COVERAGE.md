# Simflate MCP coverage audit (read-only, before session 51 MCP test)

Repo: D:\Gaia\Projects\Stephen Newby\Sheet Metal Inflation Simulator v2 (branch v2-thickness).
Sources read: ui/src/mcp/tools.ts, sceneTools.ts, devTools.ts, bridge.ts (server instructions), and the UI files named below.

Key fact: every UI export goes through `io/files.ts saveFiles`, which opens a native "Save as" dialog. So an AI that reaches an export with `ui_click` gets stuck at a dialog it cannot fill. "Only ui_click" below therefore means "not really reachable".

## 1. Feature table

| Feature (UI file) | MCP tool | Notes |
|---|---|---|
| File: New project (TopBar) | new_drawing | |
| File: Open .simflate / .simform / .simscene | open_project | |
| File: Open recent | n/a | AI uses paths; fine |
| File: Save | save_project (no path) | |
| File: Save as | save_project (path) | |
| File: Save as Rev (TopBar.tsx:404) | MISSING (partial) | AI must work out the next Rev file name itself; no `rev: true` option |
| File: Import .simflate with picks (ImportProject.tsx) | import_project | |
| File: Import drawing SVG / DXF / DWG / .ai | import_file, import_svg_text | |
| Line types dialog on import (LineTypesDialog.tsx: map each layer / colour to a line type) | MISSING | import_file only reads layer names; fix after with set_shape / move_shape |
| File: Export .simform (Forms Export) | export_sim_file | |
| File: Export .simscene (Scenes Export) | export_sim_file | |
| Draw: rect, circle, ellipse, diamond, triangle (equal), pill, polygon, line, path | add_shape | |
| Draw: Egg / body, Pebble / star, Triangle unequal, Freehand, Builder, Points | MISSING | path points is the workaround |
| Draw: Text tool (fonts on this computer) | MISSING | workaround: import_svg_text with paths the AI makes |
| Draw: select, delete, group / ungroup | select, delete_shapes, group_shapes | |
| Draw: cut / copy / paste / duplicate (Ctrl+D) | MISSING | add_shape again with the points |
| Draw: align (left, right, top, bottom, centres, middles) (ShapePanel) | MISSING | set_shape x/y by hand |
| Draw: Select other (same layer / colour) | MISSING | get_state lists by layer; minor |
| Draw: All to Construction | all_to_construction | |
| Draw: Shapes tree drag | move_shape (ui_drag_row for testing) | |
| Draw: layer eye | set_layer_visible | |
| Draw: undo / redo | undo | |
| Weld check | check_drawing | |
| Inflate settings, presets, quality, plates, smooth mesh settings (InflatePanel) | set_settings, get_settings, apply_preset | free-form settings object |
| Solvers panel: solver, revision, collisionLimitMm (SolverPicker) | set_settings | names in text are partly old (see 2) |
| Solvers panel: time table (RUN_TIMES) | MISSING | only ui_click + screenshot; useful for an AI choosing a solver |
| Run, stop, wait, sweep, frames, history | inflate, stop, wait_until_settled, sweep, set_frame, frame_history | |
| Results, heights | get_results, measure_heights | |
| Inflate look (finish list, analysis looks) | set_view look | |
| Inflate finish options (LookPalette: metal, coat PVD / iridescent / heat / powder / candy, PVD colour, weld style, pressed pattern, hammertone, two-tone colours, polished tops, weather) | MISSING | only on scene items via finish; the live piece and a saved form cannot be given them |
| Position flat / wall / standing, tilt, spin, softness (PositionControls) | set_view position / tilt / spin; set_lighting shadow_softness | |
| Save form | save_form | |
| Forms: open, rename, delete | open_form, form_edit | |
| Forms: "Copy these settings onto the board", "Restore" (SnapshotsPanel.tsx:41/49) | MISSING | |
| Forms to scenes: add to new scene / chosen scene, several at once (SnapshotsPanel, FormCard) | scene_new + scene_add_items | covered |
| Inflate / Forms 3D export: KeyShot GLB, SketchUp DAE, Rhino 3DM, OBJ, STEP, STL, 3MF (ui/exports.ts) | PARTIAL: export_mesh (OBJ, STL only, live run only) | GLB, DAE, 3DM, STEP, 3MF MISSING; a saved form in Forms cannot be exported at all; no Package textures choice |
| Animation export: Alembic / GLB, frames, fps, units, up, size estimate (AnimationExport.tsx) | MISSING | only ui_click, ends at a save dialog |
| Export picture PNG / JPEG and size (quickPng.ts) | PARTIAL: screenshot (800 px default, long_side), render_picture (Scenes only) | no "save picture of Draw board / Inflate view to a path at 4K"; screenshot returns the image, does not write a file |
| Flat outline DXF / SVG, all or selected (ExportTab outlineItems) | PARTIAL: export_svg (all only) | DXF MISSING; "selected only" MISSING |
| Web 3D preview export, scene and form, baked shadows, size bar (WebPreview.tsx, share/capture.ts) | MISSING | only ui_click |
| Scene exports: KeyShot GLB + HDR + read-me, SketchUp DAE, Rhino 3DM, OBJ, STEP, STL, 3MF, Package textures, Mapping honoured (SceneExports.tsx, io/sceneExport.ts) | MISSING | the main new session 45 / 50 work has no tool |
| CAD model export (as imported) | model_export | |
| Scenes: new, open, rename, duplicate, delete | scene_new, scene_open, scene_edit | |
| Scenes: copy items to scene, merge scenes | scene_copy_items, scene_merge | |
| Scene items: add, update, remove, group / ungroup, hide, presets, snap to ground | scene_add_items, scene_update_items, scene_remove_items, scene_group | |
| Scene item duplicate in the same scene (MaterialMenu Ctrl+D) | MISSING (partial) | scene_add_items again loses own material; check whether scene_copy_items allows to_scene = open scene |
| CAD model ungroup into parts (MaterialMenu) | not checked in depth; no explicit tool seen | |
| CAD models: import, edit, recipe | import_model, model_edit, model_recipe | |
| Materials: library, Tint, Roughness, Scale, Mapping, Rotate (SceneMaterials) | scene_add_items / scene_update_items material {id, color, roughness, size_mm, rotation, mapping} | |
| AI materials, linking, find same | material_create, material_edit, material_group, material_link | |
| Labels | label | |
| Environment: pick, save, rename, delete | environment | |
| Environment: Import HDRI (.hdr / .exr) (RenderSection.tsx:309, viewer/customHdri.ts importHdris) | MISSING | |
| Environment: HDRI, Rotation, height, brightness, edges, background, blur, room, warmth, floor, reflections, shadows, AO, shadow colour | set_lighting | |
| Pieces reflect each other | render_picture pieces_reflect only | not in set_lighting / get_scene lighting |
| Camera: save, pick, update, rename, delete | camera | |
| Camera: Duplicate (studio.duplicateCamera) | MISSING | |
| Camera: Revert, Lock, Free view (studio.revertCamera, toggleLock, pickFree) | MISSING | |
| Camera: Distance, Rotation, Height sliders (studio.setOrbit) | MISSING | set_camera takes position / target only; AI must do the trig |
| Camera: Twist (studio.setTwist, roll) | MISSING | no roll anywhere in set_camera |
| Camera: Standard view (front, back, sides, top, three-quarter) | MISSING | |
| Camera: Focal length keeping framing (studio.setLensKeepFraming) | MISSING (different) | set_camera lens_mm only changes the angle (framing changes) unlike the UI |
| Camera: depth of field | set_camera depth_of_field | |
| Camera: Fit | set_camera frame / fit | |
| Render picture, aspect, size; render several (RenderFrames) | render_picture, render_batch | |
| Scene undo | scene_undo | |
| Windows, pause, look, dev | window_*, resume_control, screenshot, record, view_stats, console_log, inspect, dev_eval | |

## 2. Out-of-date descriptions

1. bridge.ts server instructions: Balanced `C = V3 "+ collisions"`; the UI calls it "V2 + collisions" since session 48. Same in tools.ts:548 error text ("C (V3, with collisions)").
2. set_settings: example only `solverRev:"B"`; no mention of solverRev C, collisionLimitMm, xfine on every solver, or smooth mesh setting names (edgeRipples, ridgeSharpness, wavesPerEdge, seamStiffness, fixOutline).
3. set_lighting: `light_angle`; the UI renamed it "Rotation" (session 49). Mentions "in Render" (now Scenes / the Render button).
4. set_view: "tilt / spin ... used by the Render view only": Render view is now the Scenes tab.
5. render_batch: "(Export → Render several)": that UI was replaced by the frames list in the Export tab (RenderFrames.tsx).
6. material_create: "It is mapped in real millimetres from all sides" and maps "mapped from all three sides (no UVs needed)": now there is a mapping option (box / uv) right in its own input.
7. new_drawing: "like File → New": the menu row is now "New project".
8. export_mesh: "OBJ (+ MTL, for KeyShot ...)": the UI's KeyShot export is a GLB now; OBJ is no longer the KeyShot route.
9. Server instructions say nothing about exports (scene GLB / 3DM etc, animation, Web preview, pictures) and still use "Scenes (feature 8 / 12)" internal numbering.
10. camera: lists save / pick / update / delete in text; the enum also has rename (text omits it). No duplicate, though the UI has it.
11. set_camera: lens_mm text does not say the framing changes (the UI keeps framing); a newcomer will expect the UI behaviour.

## 3. Top 5 gaps to fix before the test

1. Scene 3D exports: add `export_scene` (format glb_keyshot | dae | 3dm | obj | step | stl | 3mf, path, package_textures) in ui/src/mcp/sceneTools.ts, calling sceneParts / sceneGlb / scene3dm ... from io/sceneExport.ts and writing with mcp_write_base64 (KeyShot also writes the .hdr and read-me).
2. Form / piece 3D exports: widen `export_mesh` in ui/src/mcp/tools.ts to the ui/exports.ts set (glb, dae, 3dm, step, 3mf), with `form` (export a saved form, not only the live run) and package_textures.
3. Animation export: add `export_animation` (format abc | glb, frames all | 250 | 100 | 50, fps, units, up, path; returns size and seconds) in ui/src/mcp/tools.ts, lifting the build step out of ui/AnimationExport.tsx.
4. Web 3D preview: add `export_web_preview` (scene or form, shadows on / off, path; returns MB and email-safe yes / no) in ui/src/mcp/sceneTools.ts, reusing the WebPreview.tsx capture code.
5. Camera tab and HDRI: extend `set_camera` (distance, rotation, height, twist, standard_view, keep_framing for lens_mm) and `camera` (duplicate, revert, lock) in ui/src/mcp/sceneTools.ts using studio.setOrbit / setTwist / setLensKeepFraming / duplicateCamera; add `environment` action import_hdri (path) via viewer/customHdri.ts importHdris.

Next after those: DXF and "selected only" in export_svg (tools.ts, io/flatExport.ts buildDxf); save picture to a path for Draw / Inflate / Forms (ui/quickPng.ts); Inflate finish options for the live piece (set_view); fix the out-of-date texts in section 2.
