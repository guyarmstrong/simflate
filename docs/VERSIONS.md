# Simflate versions

The version is set in one place: `version` in `package.json` (x.y.z). The
installers read it from there (`tauri.conf.json` points at it); the app shows
it as **v x.yz** — major . minor patch — on the start-up screen, in the top
bar's tooltip and in crash reports. `src-tauri/Cargo.toml` carries the same
number.

A release is a git tag `v` + the version (`v1.0.0`). Pushing the tag builds the
Windows and Mac installers on GitHub and attaches them to a draft release
(private until published; GitHub → Releases).

To make a new version: change `package.json` (and `src-tauri/Cargo.toml`), add
a line below, commit, then `git tag vX.Y.Z && git push origin vX.Y.Z`.

| Version | Shown as | Date | What |
|---|---|---|---|
| 1.0.0 | Simflate v1.00 | 2026-10-26 | First Simflate release (was BlownSim v2): round mode with Fold over, splash screen, crash reports, new icon. |
| 1.1.0 | Simflate v1.10 | 2026-10-26 | Export outline (DXF / SVG), Ctrl+C to Illustrator, Pebble / star tool, reproducible re-runs; nine example forms on a fresh install; snapshots from older versions get their smooth mesh back; Mac app ad-hoc signed. |
| 1.1.1 | Simflate v1.11 | 2026-10-26 | Short screens: Draft and Inflate tool columns shrink, then go two side by side, before scrolling; Contact view moved beside the Plates eye; plates, their eye and Contact hidden for solvers without plates (Specified geometric, Reference, Symmetric). DWG import (desktop). |
| 1.1.2 | Simflate v1.12 | 2026-10-31 | Reference and Symmetric on Apple-silicon Macs (our OpenCourant Mac build, same results as Windows); Mac icon without the black tile; Mac clipboard (Illustrator paste); Height view from the seam; Seam stiffness default 50, Edge ripples default 0. |

| 1.1.3 | Simflate v1.13 | 2026-11-02 | Mac only: Reference and Symmetric on Intel Macs (universal engine, Mac build 4e4233a); starter fix for an unset count; one engine thread on Intel Macs and on small models. Windows engine unchanged. |
| 1.2.0 | Simflate v1.20 | 2026-11-30 | Scenes (forms and CAD models placed in rooms, groups, labels), environments and cameras, full-quality renders and render batches, real-world shadows, materials that don't repeat, scene exports (Rhino blocks, OBJ / STL / STEP / 3MF, Web 3D preview, animation), .simform / .simscene files, Windows-style menus with Save changes?, and the AI connection (Claude drives Simflate, in its own windows). |
| 1.2.1 | Simflate v1.21 | 2026-12-02 | ChatGPT for desktop connects from Settings; each AI app shows when it last connected. |
| 1.3.0 | Simflate v1.30 | 2026-12-06 | Draw-in correction: Simflate adjusts the outline so the inflated piece lands on the drawing. Text stays editable until Create Outlines. Last version before solids and vacuum (2.0). |
| 1.4.0 | Simflate v1.40 | 2026-12-22 | 3D drawings (solids: boxes, prisms, tilted solids, balls, cylinders, cones) inflated or vacuum-formed, partly rigid panels and lines; flat patterns (bends, seams, edit overlaps, DXF / SVG nesting); 3D import as Rigid / Construction items with clamps; SketchUp copy / paste and .skp in 3D Draw and Scenes; Endless environments (Night, Park, City, day and night); Wrapped welds and zebra on 3D forms, faster depth of field, Web 3D preview; new standard settings, lighting and cameras; Stop at limit stops runaway forms. (Planned as 2.0; Guy chose 1.4.) |
