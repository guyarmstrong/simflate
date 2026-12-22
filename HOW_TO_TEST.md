# How to test Simflate

Everything here is double-click or one command. You never need to edit code.

Your drawing and settings are saved automatically and come back next time you open the app.

## New in session 78: Stop at limit on flat pieces

- **Inflate, flat piece:** Stop at limit now sits under Character (it was only on 3D solids). With it on, a rectangle at any pressure should settle at that pressure: no "At limit" badge, and a higher pressure gives a taller piece.
- **A ball (3D Draw, 600 ball, pressure 100):** still stops at its limit ("At limit", red mark on the timeline).
- **Fresh start:** close and reopen the app without opening a file: Studio lighting, white sweep in Scenes.

## New in session 77: files open as saved, standard settings, cameras

| Try | How | What you should see |
|---|---|---|
| **New file starts standard** | File → New project, then Inflate and Scenes | 0.5 mm, Character 100, pressure 89, Game engine V2; Scenes in the Studio lighting on a white background (white fading to light grey); no unsaved dot by the name. |
| **Project keeps its lighting** | Change the lighting, shadows or lens, save, start a new file, open the project again | The new file is standard; the project comes back as you saved it. |
| **Weld fillet follows thickness** | Inflate: change Thickness; then type a Weld fillet | It shows 1.5 x the thickness (0.75 at 0.5 mm); after typing, a reset arrow; click it to follow the thickness again. |
| **Welds on** | Inflate: click Welds off; right-click it for the styles | Rev B picked, Wrapped for 3D forms. |
| **Free camera** | Scenes → Camera tab | Free camera always first; a new scene starts at the standard view, 50 mm, the whole scene in view. |
| **Reopen through a camera** | Save a camera, look through it, save the project, open it again | It opens through that camera; Free camera goes to the standard view. |
| **Faster Scenes** | Scenes → Draw → Scenes | Scenes shows at once the second time. |
| **Opening a .simscene** | File → Open a .simscene with forms and a CAD model | The forms and the model are there (they used to go missing). |

## New in session 76: Endless in the panel, tree and exports

| Try | How | What you should see |
|---|---|---|
| **Endless as a background** | Scenes → Environment tab → Background row → Endless | Four dome pictures below the row; pick one and the HDRI changes to suit it. |
| **Best HDRIs first** | With a dome picked, open the HDRI list | "Best with <dome>" at the top, a line, then the rest; the arrows step only through the best; an HDRI that doesn't suit shows an amber dot. |
| **Endless group** | The bottom of the scene tree | "Endless · <dome>" with a lock: Sky, Ground and (City) Props. Hide them, change prop materials, Sky brightness, Ground tint and brightness. No moving or deleting. |
| **Leave Endless** | Background → Studio (or any other) | The Endless group goes and the lighting is back as it was before Endless. |
| **Saved environment changed** | Pick a saved environment, change anything | A dot on its row with Save, Save as new and Revert; picking another drops the change. |
| **Exports** | Export with Endless on | An Include environment tick; off by default, the props and ground stay out of the file. |
| **Web 3D preview** | Export → Web 3D preview with Endless on (City night) | The dome's sky and ground round the pieces, props in place. Zoom right out, drag to the top and to the ground: the camera stops inside the circle and at the ground. |
| **Hidden items** | Scenes: click an item's eye off, then click where it was | The click goes through it. Pick it (or its group) in the tree: the handles come up and it moves. |

## New in sessions 73 to 75: Endless environments

| Try | How | What you should see |
|---|---|---|
| **Endless Night** | Scenes → Environment tab → Background: Endless → Park night | A starry dome all round; the lawn and grass fade into the glow with no dark band; from a high camera the dome comes down to meet the grass. |
| **Endless Park** | Background: Endless → Park day | A park picture all round, its treeline a little above the lawn's edge, the lawn melting into it. |
| **No repeat in the grass** | Night or Park, look down at the lawn from a high camera | Broad light and dark patches, no diagonal stripes. |
| **Ground off** | The Endless group at the bottom of the tree → Ground row's eye | The built-in lawn / paving goes; use your own ground. |
| **Four domes** | Background: Endless → pick one of the four pictures | The four domes: Park, Night, City by day, City at night. The HDRI switches to one that suits the dome. |
| **City by day** | Endless → City day | A European plaza all round (cafés, shops, people behind the trees), our paving fading into its floor with no line. |
| **City at night** | Endless → City night | The same plaza at night with warm shop and lamp glows; the paving warm all the way into the picture, no grey band. |
| **Your City scene** | Open Endless dome test Rev A, pick environment City day, then City night | The same props (lamps, planters, café umbrellas, bikes) in both; they sit in front of the picture and blend with it. |

## New in session 44

| What | How | What you should see |
|---|---|---|
| **Balanced with collisions** | Inflate tab → Solver → "Balanced · Static analysis + collisions V3" (Collision limit slider below, as Fast V3). Use Draft or Medium. | Parts that V2 lets pass through each other (a narrow strip by a hole, an O in a U's mouth) stay apart; elsewhere the same shape as V2. On Final it stops early for now: use V2 there. |
| **Solver box** | Pick any solver | The closed box shows only the method and version ("Static analysis + collisions V3"); the list keeps the tier column. |
| **Quick collision check** (Claude's tool) | `node scripts/collision-check.mjs` | A table of V2 against V3 on three small cases in 3 to 5 minutes. |

## Opening the app

| What | How | What you should see |
|---|---|---|
| **The app** | Double-click **Simflate** on the desktop | A black console window (leave it open — it's the development setup; the installed app has none), then the **start-up screen** (big icon, "Simflate", progress bar) and the Simflate window. After a code change the first start rebuilds for a minute or two. |
| **Re-run the test shapes** | Double-click **`Run test shapes.cmd`** | A console counting frames for the test runs. Then Forms → Test runs. |

To close: close the app window, then the black console window. The version
(Simflate v1.11) is at the bottom of the start-up screen and when you hover
over "Simflate" in the top bar.

If something goes wrong a **crash window** says so: your work is autosaved;
**Copy report** or **Save report** and send it to Claude; **Keep working** or
**Reload**.

> Advanced (optional): from a terminal in this folder, `npm run app`, `npm run preview`, `npm run suite`, `npm test`.

## 1 · Draft — what to try

1. **Draw a rectangle by dragging.** Pick the rectangle on the left (or press **M**) and drag on the board. Hold **Shift** for a square, **Alt** to draw from the centre.
2. **Draw by typing.** With a shape tool, **click once** (don't drag) → a box asks for exact width/length (or diameter, or radius + corners for a polygon).
2a. **New shapes** (session 11), on the left:
   - **Triangle** (**R**): a switch at the top (and in its size box) between **Equal sides** and **Unequal**. Unequal: type a base and its two angles; on the board each **side length** and each **corner angle** shows as a label — click one and type. A new angle swings that corner's second side round like a hinge (both side lengths at that corner kept); a new length slides the far corner along the side. Rotate it and the labels follow.
   - **Diamond** (**D**): width and length, as usual.
   - **Pill** (**O**): width, height and corner **radius**, each on its own (radius of half the height = round ends). Stretch it and the corners stay truly round; **R** in the top bar or the **R** label on the board changes the radius.
   - **Circle**: one **Ø diameter** dimension; it only ever scales evenly.
   - **Egg** (**G**): click on the board → a wizard: **Egg / Peanut / Ant** presets, or up to four parts in a row, each with length, width and a **fat end** slider (left · even · right), joined at a **waist** width. Live preview.
   - **Pebble / star** (**S**, under Polygon; session 20): no drawing — a wizard opens straight away. **Pebble / Starfish / Star** presets (first time it opens on Pebble), a live preview, then **Points**, **Size**, **Inner** (valleys as a % of the tips: near 100 = pebble, low = arms), **Tip / Valley rounding**, **Edges** Sharp · Rounded (bowed out) · Flowing (bowed in) · Wavy, **Edge curve**, **Organic** and **New variation**. OK puts it in the middle of the board. Try going from Pebble to Starfish to Star with the sliders alone.
   - **Text** (**T**, the **A**): click on the board → type a few letters, pick a **font** from this computer, **Bold**, and the **height of the capitals** in mm. More than one letter warns that each letter is its own piece (longer to inflate). On the board, **Height** in the top bar scales it evenly.
2b. **Pen and Shape builder** (session 12), at the bottom of the tools:
   - **Pen** (**N**), **Points**: click for a corner, click-and-drag for a curve (Alt while dragging bends only the outgoing side), **Shift** keeps a line to 15° steps; points snap like weld lines. Click the **first point** to close it into an outline; press **Enter**, or click the last point again, to leave it open (a weld line). **Backspace** takes back the last point.
   - **Pen**, **Freehand**: just draw with the mouse held down. End near where you started and it closes into a smooth outline; otherwise it's an open weld line.
   - **Builder** (**Shift+M**): draw two or three overlapping shapes, select them (or select nothing to use every outline), pick Builder. The regions they make show dashed; the one under the mouse lights up. **Click** a region, or **drag across several**, to merge them into one shape; **Alt**+click / Alt+drag deletes regions (red). Whatever is left over becomes separate pieces, like Illustrator. Anything that has been through the builder is a fixed **Built shape** — like an imported DXF you can only move, scale, stretch (W / L) and rotate it.
3. **Polygon corners.** Choose the polygon tool (**P**); type the number of corners in the bar at the top, or press **↑ / ↓ while dragging**.
4. **Dimensions.** A selected shape shows its **width** (horizontal) and **length** (vertical), measured between its two furthest points. **Click a number, type a new size, press Enter** — the shape scales to exactly that size.
   - The **chain link** — just off the shape's bottom-right corner on the board, and between W and L in the top bar — linked = the whole shape scales evenly; broken = only that direction stretches.
5. **Rotate.** Drag the round knob above the shape, or just outside a corner (**Shift** snaps to 15°), or type an angle in **∠**. The dimensions stay horizontal/vertical, showing the overall size of the rotated shape.
6. **Scale freely**, then type a dimension again → it snaps back to exactly that size.
7a. **Paste from Illustrator or Word** (desktop app): select a shape there, **Ctrl+C**, come back to Draft, **Ctrl+V** (or Edit → Paste). It lands in the middle of the view at its real size (Illustrator: as drawn; Word: the shape's size on the page) as a fixed outline, like an import. **Ctrl+C / Ctrl+X / Ctrl+V** also copy, cut and paste shapes inside BlownSim (Edit menu too). In the browser version only Illustrator copies paste. **Edit → Illustrator pastes: real size | DXF mm (×2.83)** — a DXF opened in Illustrator comes in 2.83× small (Illustrator reads each DXF unit as a point), so pick *DXF mm* for those; each Illustrator paste's message also has a button to switch (and resizes that paste). Messages close with the **×**.
7a-i. **Outlines that touch** (Illustrator Shape Builder shapes): open `samples/touching-island.svg`, or paste your own. Choose Outline and Weld line, and the check should go green with a grey **Tidied:** line under it: 1 touching point, 1 duplicate, 1 stray line. Now draw a shape that really overlaps another: a red **ring** marks the spot on the board, and in the Line types preview.
7a-ii. **Welds on, X fine, analysis looks**: press an active analysis look (Zebra, Height, Creases, Mesh) again to go back to your finish. with **Welds on** there should be no dotted, stepped hairlines across the sheet. Pick the **Steel** solver: Mesh now offers **X fine**, for narrow channels (each step about 8× as long as Final).
7a-iii. **Iridescent colour shift**: pick the Iridescent coat and drag **Colour shift**. Left: the Glancing colour stays at the very edges. Right: it covers most of the surface, with the Face-on colour only where you look straight at it. Old pieces look as they did.
7a-iv. **Illustrator files**: drag an **.ai** onto the window, or use Import. It comes in like a paste: real size, with its layers and colours in the Line types window. A file saved without "Create PDF Compatible File" says so.
7b. **Palette order**: Import, Fit and Select at the top; then Weld line, Pen, Circle, Ellipse, Egg, Triangle, Diamond, Rectangle, Pill, Polygon; Text and Builder at the bottom.
7. **Import** a DXF, **DWG** (desktop app; AutoCAD 2000–2018+ files) or SVG (**File → Import**, the Import button on the left, or drag the file onto the window). Try a Pentagonal Nova part DWG: the Cone Hub comes in at 133 × 89 mm with its five holes. Type the real width into the dimension to scale it correctly.
8. **Cut-outs.** Draw a circle inside a rectangle → it becomes a welded cut-out (ring weld). The **Weld check** panel confirms "One sealed piece". Overlapping shapes turn red (welds can't cross).
9. **Weld lines (quilting).** Pick **Weld line** (or press **W**) and drag across a shape. It snaps to corners, centres, edge middles and edges (a small marker says which); **Shift** keeps it to 15° steps. Try a hexagon with lines from the centre to every corner, or a square with a cross. Weld lines that cross are welded together.
10. **Line types.** Every line is one of: **Outline** (the edge, welded all round — inside another outline it's a welded cut-out), **Weld line** (quilting seam inside the piece; open or a closed loop — a loop is welded round, *not* cut out) or **Construction** (switched off: dashed grey, ignored when inflating). Select any line and use the three-way switch at the top of the Shapes panel.
    - **Importing with welds on their own layer or colour:** try `samples/quilt-by-layer.dxf`, `samples/quilt-by-colour.dxf` or `samples/quilt-colours.svg`. A **Line types** window opens: one row per layer/colour, with the file's colour as a little swatch (only there — the board stays monochrome). Pick Outline / Weld line / Construction / **Leave out** for each; the preview and the weld check at the bottom update as you go. It guesses from layer names (WELD, SEAM, CENTRE, DIM…) and remembers your choices for next time. Reopen it later with **Line types…** in the Shapes panel.
    - **Importing everything on one layer** (`samples/quilt-one-layer.dxf`): no window; closed loops come in as outlines, open lines as weld lines. Fix by hand: **double-click** a line to pick it out (Shift+double-click for more, or drag a box *inside* the outline — it only grabs lines the box touches), then switch its type, or press **Delete** to remove it. **Same layer** selects everything from the same layer/colour.
11a. **Align.** Select two or more shapes (Shift-click, drag a box, or Ctrl+A): six align buttons appear at the right of the top bar — left / centre / right, then top / middle / bottom, lined up on the selection's outer box (like Illustrator). An imported drawing that is fully selected moves as one piece. Handy for centring a cut-out or weld line in an outline.
11. **Save your work.** The **New / Open / Save** buttons beside the menus (Save turns orange when there are unsaved changes), or **File** (top left, next to **Edit** and undo / redo) → Save (Ctrl+S), Save as (Ctrl+Shift+S), **Save as next revision** (makes "Name Rev B"), Open (Ctrl+O), New (Ctrl+N), Import DXF/SVG (Ctrl+I). Projects are `.simflate` files (older `.blownsim` open too): the drawing, settings, finish and colours. The orange dot by the name means unsaved changes.
11d. **Recent projects**: **File** lists the last few projects you opened or saved (newest first, with when); the empty Draft board shows them too — click one to open it. A project that has been moved or deleted drops off the list when clicked.
11e. **Export outline** (Draft → **Export** tab, right panel; session 34, was a top-right button): **Selected** pieces or **All**, as **DXF** (AutoCAD, laser / waterjet) or **SVG** (Illustrator), real size in mm, Outline / Weld / Construction each on their own layer. Try `samples/export-test.svg` in Illustrator and `samples/export-test.dxf` in CAD. No DWG: open the DXF in AutoCAD and Save as DWG. **Ctrl+C** on the board now puts the selection on the clipboard as an SVG drawing: paste it straight into Illustrator (tell Claude if it arrives as text instead of shapes, and which Illustrator version).
11f. **If something goes wrong** (session 20): a damaged project opens without the broken shapes (it says how many). If the crash window keeps coming back after **Reload**, press **Empty board** — a copy of the last drawing is kept.
11c. **Export tab** (session 34): every mode's right panel ends in an **Export** tab — Draft **Shapes | Export**, Inflate **Settings | Export**, Forms **Forms | Render | Export**. **PNG image** saves whatever the main view shows at **1K / 2K / 4K** (remembered). Draft adds the outline (DXF / SVG); Inflate adds KeyShot, OBJ, SketchUp, STEP, STL of the live result (no need to save a form first) and the outline; Forms has the 3D exports. They're also at the bottom of **File**.
11b. **Edit** menu (top left): Undo, Redo, Duplicate, Delete, Select all, Select none — with their shortcuts shown.
12. **Undo / redo**: Ctrl+Z / Ctrl+Shift+Z. **Delete**: Del. **Duplicate**: Ctrl+D. **Nudge**: arrow keys (Shift = 10 mm). **Fit to screen**: F.

## 2 · Inflate — what to judge

- **Changing the pressure or Target height inflates again from flat** (session 20; Fast, Steel, Specified geometric), so the same settings always give the same shape and a saved project reproduces what you saw. Lowering works too. Scrub the timeline to watch any run rise. Reference still raises its running engine.
- **Specified geometric**: past a realistic height for the shape (about half its narrowest width) a note says *Beyond realistic max height of N mm* — it's still built as asked.

Use the switch at the top: **Draft** → **Inflate** (pressure gauge) → **Forms** (blown cushion). Press **Inflate** (or click a preset) and watch it blow up live.

- **Presets**: Balloon, Pillow, Geometric, Soap film. Change pressure, character (or Advanced → bottom stiffness / soap) by hand and the title and the **Custom** chip show you've left the preset. Plates are separate: any preset works with Plates on or off; switching Plates on fills in a gap that suits the shape (20 % of its narrowest width).
- **Brushed** and **Heat tint** settings: click the finish again to open its panel. Brushed: grain **direction** and **grain size** (the grain is laid on the flat sheet and follows the metal as it inflates). Heat tint: pattern **size**, **position** across / up, and **colour range** (straw only ↔ through to blue).
- **Weld** (materials palette on the left, under the finishes): turns the TIG weld on or off round the outline and every hole. On polished / mirror / brushed / bead-blast it shows the weld bead with the heat-tint rainbow of an unpassivated weld (blue → purple → bronze → straw, fading out). With a colour (PVD / iridescent / heat tint) it shows a bare polished stainless seam where the welding burnt the coating off. Internal laser weld lines stay clean. Try `samples/rounded-tag-with-hole.dxf`. Is the band the right width and colour compared with Full Blown photos?
- **Pressure** slider: raising it carries on from where it is. Lowering it does nothing until **Re-run** — creases are permanent, like real steel.
- **Pressure sets how much it inflates** (session 4): the slider is spread evenly — on a 300 mm square, 20 ≈ 12 mm tall, 30 ≈ 35, 40 ≈ 67, 50 ≈ 92, 60 ≈ 111, 77 ≈ 130, 100 ≈ 145. Presets and older projects were converted so they inflate exactly as before (their numbers look higher now).
- **Target height** (Inflate by → Target height): type e.g. 20 mm — it eases the pressure up and brakes, settling close to what you typed (usually within a millimetre or two; it's a target, not a guarantee). If a shape can't get that tall (quilted pieces) it stops at full pressure.
- **Sharp corners** (session 5): welded tips sharper than a right angle now stay stiff — the tip keeps its drawn shape and stays low instead of pulling in to a needle and spiking up. Try a triangle or a star on Final. Square corners still pucker as before.
- **Crumpling fixed** (session 5): Final-mesh pieces (especially in Target height mode) could suddenly crumple on one side. That came from a jolt in the first frames; it's gone. If you ever see it again, note the shape, mesh and settings.
- **Thickness**: slider 0.1–3 mm; type any value down to 0.01 mm in the box.
  - **Show at the edges** (switch under it): on = the smooth mesh shows both sheets and their cut edge at tips and corners; off = thin sheets meeting at a sharp edge. Look only — flipping it re-smooths, it doesn't re-inflate. Exports follow it.
  - Zoom into a tip with the **Mesh** look: the cut edge should be a clean, even band (no sawtooth lip where it meets the sheet). At the very tip the edge is rounded (the weld's rounding carries right round the point); it sits up to one sheet thickness outside the drawn outline there.
  - **Welds on**: the TIG pulses (ripples on the bead) are evenly spaced all the way round, about 1.6 mm apart; when zoomed out far they fade away rather than turning into uneven stripes.
- **Small windows**: drag the window to half the screen — the right panel stays on screen, the top bar goes icon-only (hover for names) and the bottom bar keeps Frame and Height.
- **Character**: Balloon (soft, rounded) ↔ Geometric (stiff, faceted). Underneath it shows the sheet thickness this behaves like at your piece's size. Changing it re-runs straight away.
- **Edge ripples**: pleats where the metal is squeezed along a weld (the ripples beside welds on quilted panels, the pleats round a pill's rim). Spaced by the sheet thickness. Shown on the smooth mesh; moving it re-smooths without re-running. Quilted cells are small, so push **Pressure** to 100.
- **Outline**: *Draws in* — the weld pulls inward and creases unevenly, like the real thing. *Fixed* — the piece inflates just as freely (same height, same creases), then the weld is laid exactly onto your drawn outline. Use it when a render needs the exact boundary.
- **Plates**: on/off and finished thickness — gives the flat-faced "pill".
- **Mesh** (one row right under Solver — solver and mesh decide the speed): *Draft* (fastest, rough creases — for finding the look), *Medium* (good creases, still quick — the default), *Final* (finest creases and smoothest render mesh — for exports, slower).
- **Changed the shape in Draft?** Going back to Inflate re-inflates the new shape straight away (Fast / Steel); on Reference the old piece is cleared and you press Inflate.
- **Imported curves** (session 13): DXF / Illustrator splines no longer tear the sheet (the spiky broken forms 1, 6 and 9 in *Atrium leaves*). Target-height runs keep going until they reach the height or full pressure; if the height is out of reach a note says so.
- **Looks** (left-hand column):
  - *Finish* (quick picks): polished, mirror, brushed, bead-blasted — rendered balls, wearing the colour you've picked.
  - *Colour* — a 3 × 2 grid: **Silver** (bare), **PVD** (stock presets, named: Gold, Rose gold, Champagne, Bronze, Black, Graphite), **Iridescent**, **Heat tint**, **Powder** (opaque paint: RAL presets, Gloss matt ↔ high, Texture Smooth / Fine / Hammertone, Metallic — hides the finish, covers the welds as a ridge, fills fine patterns) and **Candy** (coloured glass over the finish: Strength light ↔ deep; the finish and pattern show through, the colour deepens at the edges). The coats go **over** the finish (Brushed + gold PVD = satin gold, Bead-blast + blue = shot-blasted blue): **PVD** (any colour + presets), **iridescent** (beetle two-tone: one colour face-on, another where the surface turns away), **heat tint** (straw → bronze → purple → blue). The first square, **Silver**, is bare stainless (no colour) — one click back from any colour. Click a colour square to put it on (its settings open); click it again for the settings. The name under the squares says what's on.
  - *Pattern* — a pressed (embossed) sheet like the Steel Color catalogue, on any finish and colour: click the ball, pick **Linen, Dots, Chequer, Dune / 5WL, 6WL, Drops, Rain, Pearl** (or None); **Size** (mm), **Depth**, **Angle**, **Pressed in** (any pattern the other way: dots become dimples), and **Polished tops** (the raised parts polished back to bright steel, colour left in the hollows — Duna Blu, Goccia Rosso) with **Invert two-tone** (colour on the tops, polished hollows) and **Colour line** (where the two tones meet: whole bump ↔ just the tips). It stretches with the metal as it inflates; purely visual (the inflation doesn't change). It goes into the KeyShot export (normal map + colour).
  - *Analyse*: **zebra** (kinks in the stripes are kinks in the metal), height, **creases** (scaled to each piece, so the main crease always shows), **mesh** (triangles on black). The buttons are small rendered balls (lit by the Loft), like KeyShot's material library.
  - **Plate contact** (where the sheet touches the plates) has an eye like Plates and sits beside the **Plates** eye above the 3D view, only there when plates are on; click it again for your finish. Whenever plates come into use (switched on, or a solver that uses them) they are shown, even if you hid them before.
  - **Short or narrow screens:** both tool columns (Draft and Inflate) first shrink a little, then go two side by side (Inflate: Finish + Colour beside the drawing, Pattern and below further left), and only scroll after that. Try it by making the window shorter.
- **Smooth** (top right of the 3D view): once the piece is at rest it's turned into the smooth render mesh — creases and the weld kept crisp. Exports use it.
- **Save form** (camera button, or press **S**): saves the piece exactly as on screen to **Forms**.
- **Bottom bar** (a player over the recorded frames): first frame, one back, **replay**, one forward, newest — or ← / → keys. The track fills in as the run goes (bright = recorded, faint = still to come) and the status shows how far along it is ("Inflating 62 %", "Reference 40 %") for every solver. Stop the solver with **Stop** in the panel. **Polygons** at the far right = triangles in the mesh.
- **Graphics: Built-in | GPU** (top bar, Windows): which chip draws the 3D view. Your choice applies when BlownSim restarts (**Restart now** or next time). Hover it to see the chip in use. Solvers run on the processor either way; in the desktop app Fast uses 6 cores, Steel's set-up 6 cores, Reference 4 engine copies (about twice as fast as before).
- **Export** (top right, or the **Export** tab in Forms) — of whatever is on screen, with the finish you're looking at:
  - **KeyShot (textured)** — one `.glb` file: the piece at real size with the finish and the TIG weld (bead ripples, heat-tint bands) **baked into textures**. In KeyShot it comes in as three parts: *Sheet top*, *Sheet bottom* and *TIG weld*. Keep the baked materials, or drop a KeyShot metal on the two sheets and keep the weld as it is.
  - **OBJ for KeyShot** — the same textures as separate pictures beside the `.obj` (colour, roughness, normal). If KeyShot shows the colour but not the bead's relief, put the `-normal.png` into the material's bump/normal slot by hand.
  - **STEP for CAD** — a closed solid in millimetres (made of flat triangles) for SolidWorks / Fusion / Rhino. Uses the solver mesh, not the extra-smooth one, so CAD stays responsive.
  - **SketchUp (COLLADA)** — `.dae` (+ a `-colour.png` when textures are packaged): real size in mm, one closed piece, a material per part. In SketchUp: File → Import → COLLADA. If every triangle shows a line, select it → Window → Soften Edges (~20–30°). Over 150k triangles the app asks: reduce to ~100k, or export all.
  - **Package textures** (tick box at the top of the Export tab, also in File): on = GLB / OBJ / DAE carry the baked finish and weld; off = plain stainless materials, quicker.
  - **STL**, **PNG image**.
  - All but STEP carry the **real sheet thickness**: zoom into a flat tip with Smooth on — two sheets and a cut edge (clear at 1–3 mm, very fine at 0.12).
- Mouse in 3D: left-drag orbit, right-drag pan, wheel zoom.

**PVD variation** (click the **PVD** square for its panel): under the colour, **Variation** (Even → Strong), **Variation size**, and **Position across / up** move the coating's slight colour variation round the piece. It now shows with Welds on or off.

### The two new solvers (session 16)

- **Specified geometric** (Inflate → Solver): draw a square or triangle,
  press Inflate — it appears at once and updates live. Tucks section: Per
  side, Longer sides, Width, Length, Depth, Corner fade, Edge pull-in, Edge
  lift (hover the ⓘ for what each does). For your triangles try 450 mm, Per
  side 4, Width 100, Corner fade 80, Depth 90, Edge pull-in 150. Character
  = smooth pillow ↔ sharp ridges from the corners. Works in the browser too.
- **Symmetric mesh**: Mesh look on a symmetric rectangle — no line or strip
  down the mirror lines any more.
- **Inflate panel**: full screen, every solver — nothing to scroll; hover
  any ⓘ for the description.
- **3D display switch** (Built-in | GPU) is in the 3D view's bar, left of Smooth. It only picks the chip that draws the 3D view; the solvers always run on the main processor.
- **Symmetric (accurate)** (desktop app): your triangle, square or the
  flower hexagon (welds from the centre to each corner), Mesh Medium,
  Inflate. A few minutes instead of half an hour; all corners, edges and
  cells come out the same. Try **Edge waves** 0 and 3. Weld lines are fine;
  cut-outs work round the centre (like a ring) or inside one slice. Shapes
  that aren't mirror-symmetric get a plain message instead. Test runs to look at now: Forms → Test runs →
  `ref-sym-flower` (flower hexagon, 450 mm triangles), `ref-sym-tri` (no waves), `ref-sym-tri-w3` (3 waves), `ref-tri` (old
  whole-piece Reference, for comparison).

### Specified geometric, session 17

- **Reset** (top right of the panel, beside ⓘ) puts every setting back; Undo
  is in the message. In any number box, **↑ / ↓** step the value (Shift ×10,
  hold to run).
- **Pill**: draw a circle, Side wall 100, Target height 180–300, Edge ripples
  0. Then Per side 30–60, Tuck width ~14–30 mm, Tuck length 20–60 mm, Valley
  depth 4–8 mm, Randomness 60–70 and try a few **Random seed** numbers. Small
  tucks want **Mesh → X fine** (the yellow note says when; a few seconds per
  change).
- **Tuck shape** Balloon (soft, flowing) ↔ Geometric (rounded V valleys);
  **Tuck taper** 100 closes each tuck to a point. The 🔗 next to Tuck width
  locks width, length and depth together — drag one and the tuck just grows
  or shrinks.
- On a triangle, push **Edge pull-in** high: the corners stay straight for a
  short stiff stretch (longer with thicker sheet) and the corner lines stay
  clean.
- Forms → Test runs: `geo-pill-c~smooth`, `geo17-thin2~smooth`,
  `tri-taper-1~smooth`.

### Round mode and Fold over, session 19

- Draw a **circle** (or ellipse / pill), choose **Specified geometric**. The
  **Auto Shape Detection** row picks **Round** by itself (hover over Auto to
  see); Round / Corners override it. In Round you get **Folds** (round the
  whole outline) instead of Per side / Longer sides, and no Corner fade.
- Side wall 100 (Pill), Folds ~22, Tuck width ~45 mm, length ~110 mm, Valley
  depth ~14 mm, Tuck taper 50, **Mesh → X fine**. Raise **Fold over** to
  100: seen from above each fold laps over the next like roof tiles.
- **Randomness** ~50 and a few **Random seed** numbers: only some folds lie
  over, by different amounts, some the other way.
- **Min bend** (mm): higher = softer, shallower folds.
- Forms → Test runs: `over-100~smooth` (all lying over), `over-100r~smooth`
  (with randomness).

## 3 · Forms

Three tabs across the top of the right panel, side by side like KeyShot: **Forms | Render | Export**.

Every form you save collects here with a thumbnail, the time and its key settings. Click one to view it in 3D (your live inflation is untouched — switch back to Inflate and it's still there). Hover a card to **reuse its settings** or **delete** it; double-click the name to rename. Export works on the open snapshot. Snapshots stay on this computer between sessions. In the browser version, the command-line test runs are under *Test runs* at the bottom.

**Example forms (new install only):** the first time the installed app opens, Recent already holds nine example forms (your picks, marked *from Examples*). They sit below anything you save and drop off as Recent fills up (it keeps 30); delete any you don't want and they stay gone. Your own copy of the app (which already has forms) doesn't get them.

### Render tab (pictures, not CAD)

Open a form, then the **Render** tab. The view switches to the studio: no grid or outline, the chosen background and picture shape. Everything here is Render's own: leave the tab and the piece lies flat again with your usual camera; come back and the position and the render camera are as you left them. The **Render** button stays at the bottom.

- **Geometry position** (top): **Flat / Wall / Standing**, then **Tilt** (0° on its back … 90° upright facing you) and **Spin** (turns it in its own plane, so another edge or corner comes down — e.g. a triangle at Tilt 45, Spin 45 stands on one point). It always rests on its lowest point; the camera turns round it. **Show ground (with shadow)** adds the floor and a real shadow from the studio's main light — move **Light angle / Light height** and watch it swing and stretch; **Softness** from crisp to a big softbox (greyed out without the ground).
- **Studio** dropdown with previews: Studio, Noir, Slate, White, **Gallery** (white gallery wall, as in the hexagon-flower photo — use it with Wall or Standing), Strips, Edge; then **Rooms** (Loft, Bright room, Country hall, London hall, Sitting room, Cosy room, Atelier, Hotel room, Veranda) and **Outdoors** (Garden, Courtyard garden, Formal garden, Pond garden, Park overcast), then your own HDRIs — each group has a heading. **◀ ▶** or **[ ]** step through them. **Import HDRI…** under it adds `.hdr` / `.exr` (or `.jpg`/`.png` panoramas).
- **Light angle**, **Light height**, **Brightness**, **Light edges** (crisp ↔ soft reflections) — one row each; hover ⓘ for what they do.
- **Background**: Studio, Black, White, Colour (the colour square appears underneath), Clear (see-through PNG). **Shape**, **1K / 2K**, **PNG / JPEG**.
- The view is a quick preview; leave it a second and it sharpens to **Full quality**. Orbit to the view you want and press **Render**.

Try: a triangle, Standing, Gallery, Mirror finish, Show ground on — then Tilt 45 / Spin 45 and move Light angle.

### Phase 0 checklist — please tell Claude what you think

Open the browser version → **Snapshots** → *Test runs*:

- [ ] `square-free` pillows, with creases running into the corners
- [ ] `circle-free` stays fairly smooth
- [ ] `circle-plates` is a flat-faced disc with crumpled rim creases (the pill)
- [ ] `surfboard-plates` is an even slab with rounded/tapered ends, not a tall form
- [ ] `square-balloon` vs `square-geometric` look clearly different
- [ ] In the app: your own shapes inflate live and the controls feel right

What would help most next: **4–6 real DXFs and photos of the finished pieces** (including a Jo Malone pill) to tune the look against.

**Weld fillet** (Inflate panel, under Edge ripples): the rounded edge where the two sheets meet round the outline and holes. With Smooth on, zoom right in on the rim — try 0 (knife-sharp), 1.5 and 5 mm. It's real shape now, so it goes out in the OBJ/STL export. The weld line itself never moves — the outline stays exactly where it is; the metal beside it rolls round to meet it. It fades out at sharp corners (tips, where weld lines meet the edge). Internal weld lines stay sharp. Compare test runs `star-fillet-0~smooth` / `star-fillet-1.5~smooth` / `star-fillet-5~smooth` (Snapshots → Test runs).

**New in session 8** (Inflate panel; all start switched off, so pieces look as before until you change them):

- **Ridges** (under Edge ripples): drag it up on a Geometric square or triangle with Smooth on. Long soft folds are gathered into crisp ridge lines with flatter facets either side. It can only sharpen folds the simulation made — it doesn't add tucks. Moving it re-smooths without re-running.
- **Steel solver**: now chosen from the **Solver** list at the top of the panel (session 9). It holds real steel stiffness — the sheet can't squash. Try a 300 mm square and triangle on Medium, then compare with Fast. It's slower on Final.
- **Seam stiffness** (experimental slider, 0 = as before): how hard the TIG seam resists opening like a book. Around 50 it's like the sheet itself. Look at the rim: there should be a crisp line just inside the weld and the crinkly edge should calm down. Works with either solver.
- **Triangle tips**: the inflation now runs a little further toward each point.
- **Numbers and text** now use the Inter font.
- Your leaf outlines are in `samples/leaves/` (XL, L, M, S) — open them with Import.

**New in session 9**

- **Solver** list at the very top of the Inflate panel: *Fast* (the usual live solver), *Steel (experimental)*, and *Reference (accurate, slow)* (wired in, session 10). Older projects that had the Steel switch on open with Steel.
- **Every slider** now has its number box on the same row (click it and type an exact value) with the two end labels underneath. Same in the Brushed / Heat-tint pop-outs and Render settings.
- The panel is more compact: shorter one-line descriptions, no empty gap under switch-only rows like Plates.

**New in session 10 — the Reference solver works (desktop app only)**

- Inflate panel → **Solver → Reference (accurate, slow)**. Draw or open a piece, set Thickness and either Pressure or Height, press **Inflate**. The app meshes the piece and hands it to OpenCourant (the engineering solver; since session 11 it installs with BlownSim on Windows). Frames drop into the timeline as they're worked out — roughly one every 30–60 seconds on Medium.
- The bar at the bottom of the panel shows how far it's got and the solver's own estimate of time left (that estimate is to *full*; it usually stops sooner). It stops by itself when it reaches your target pressure or height, just like stopping the pump. **Stop** keeps the frames so far.
- **Draft mesh is about 4× quicker** (≈ 8–10 min) — use it to try a shape, Medium (≈ 30 min) for a proper look. Changing settings doesn't re-run it automatically; press Re-run.
- The timeline shows the **real water pressure in bar** for Reference frames.
- It uses only Thickness and Pressure/Height for now: plates, clamp, seed and Balloon↔Geometric aren't sent to it yet, so those settings are hidden while Reference is chosen. The ⓘ next to the solver says what each one is and who made it.
- **Height is the safer target for now**: the Pressure slider reads high on the reference (slider 70 on a 300 mm, 0.8 mm square asks for 2.8 bar; the reference square is already 105 mm high at 1.6 bar).
- Results to look at (Snapshots → Test runs, browser preview): `ref-sq-0` (300 mm square, 0.8 mm), `ref-tri` (your 693 mm triangle, 0.19 mm, slider 77), `ref-leafm` (your medium leaf, 0.8 mm).

**Snapshots (session 10)**

- The **Snapshot** button is now at the bottom of the Inflate panel, next to Inflate / Re-run (the S key still works). A snapshot opens in its own finish (a gold one opens gold).
- **Saving**: the first Save each time you open the app shows the Save dialog (in the file's folder, name filled in) so it can't replace an old file by surprise. Your lost test triangle is back as `Test Project files/Triangle 0.19 mm Rev A.blownsim` (in the v1 folder).
- The good rippled Steel triangle is a passing moment: scrub back to frames ~50-70, or use Target height ~100-120 mm.

- The Snapshots tab has **This file** (the open project's snapshots, saved inside its `.blownsim` file, so they travel with it) and **Recent** (the last 30 snapshots taken in the app, from any file, each labelled with the file it came from). Quit without saving and they're still in Recent.
- Each card has two buttons: **Apply settings** puts its settings onto the shape on the board now (your shape stays). **Restore shape + settings** replaces the board; if your work isn't saved it asks *Save first / Replace / Cancel*. Ctrl+Z brings your shape back.
- Try: snapshot a piece, Save, start a new project, open the file again: its snapshots are back under This file (the smooth mesh rebuilds in a second or two). Each snapshot adds about 0.5 MB to the file.

## New in session 28: Weight and Split risk

- **Weight:** in Draft, under the Weld check ("Weight: 1.42 kg at 1 mm" for a 300 mm square). In Inflate and Forms it's in the bottom bar beside Volume. Hover for how it's worked out (both sheets of stainless, drawn area less cut-outs; frames, fittings and weld filler left out) and, with several pieces, each one's weight. It changes with Thickness, not with inflating.
- **Split risk** (under Analyse, beside Creases): green to yellow shows how hard the metal is stretched, red where it has gone past what it's likely to take. Welds count as weaker. The worst three places get numbered rings.
- **The alert:** when a run first goes red anywhere, an **amber dot** appears by "Split risk" and on the timeline at that frame, even while you look at Polished. Click either: it jumps back to that frame and switches to Split risk. Hover the dot for where (seam or sheet) and how much stretch.
- Try it: Forms → Test runs → **ref-leafm**. The dot appears; clicking it goes to frame 14, where the notch is ringed. Gentle pillows stay green: that's expected.
- It's a guide. Fast tends to read lower than Reference (its seams are smoother). Tests on real pieces would make it more accurate.

- **Plates on Reference** (also session 28): with Reference or Symmetric chosen, the Workshop section now shows only **Max Height Plates**, and the run is held between them. Checked from the command line only so far: try it in the app.
- **Steel · Rev A / Rev B (plates)** in the solver list: Rev A is Steel as before; Rev B treats the plates as part of its calculation. Rev A squashes a plated piece into a drum with steep walls; Rev B is meant to give a flat face with a rounded shoulder, as Reference does. Not compared yet: run the same piece on both.

## Known gaps (coming next)

- Edge ripples are off by default (session 23): a finishing effect, not physics. The slider is still there for the look.
- Final mode's progress bar (Final currently runs live, just slower).
- SketchUp `.skp` export — waits for the SketchUp SDK (`.dae` works now).
- **Symmetric** and **Specified geometric** solvers — being built (session 15).
- Installers are built by GitHub only when asked (to save build minutes) — ask Claude for one.
- Geometric squares and triangles are still too smooth (no V-tucks); see `docs/HANDOFF.md`.

## New later in session 42: labels as parts, depth of field

- **Labels:** put a label on (Materials → + Label), open the part in the Scene tree: the label is a row under it. Click it (or double-click the label in the view): the Materials panel shows "Label · name"; click any material (wood, gold, enamel…). Drag the label, or its arrows, to slide it; the ring turns it. Try Mapping → Cylinder on a round part: the amber frame wraps round. Back to part returns.
- **Depth of field:** Studio → Camera → Depth of field on; hold still a moment (full-quality view shows the blur). Focus: auto, a distance, or the target button then click a part. Aperture: f/1.4 very blurred … f/16 sharp. Save the camera: it keeps it. Render a picture.
- **AI:** /mcp reconnect, then ask it to put a logo on a side of a part, dress it, and set depth of field focused on an item.
- **Fast Collision Detection** (Inflate → Solver; was Fast Rev C): **Collision limit** appears under the solver, 15–60 mm (30 to start). Parts further apart than that along the drawing can't pass through each other; nearer ones can (bigger = larger wrinkles free to form). Try your folded piece at 15 and 30 and look at the fold. Compare the U runs in Snapshots → Test runs: `u-self-m10-rev1` / `-rev2`, `m20`, `m90`, `c`, `s`.

## New in session 42: material linking, CAD assemblies, HDRI room and shadows

- **Scenes → right-click a part** (tree or view): Copy material, Paste linked / unlinked material, Link materials, Unlink material, Select all with linked / same material. Linked rows show a link icon; change one linked part's material and all change.
- **+ Model with a STEP assembly:** it comes in as groups and parts. Click = whole assembly, double-click = one level in, click empty space = out. Move a part inside; give a group a material (all its parts take it). Older models: right-click → Ungroup.
- **Studio → Background → HDRI → Room size:** walls stand upright; try the Loft at 5 m.
- **HDRI shadows:** switch between Sunny street, Park (overcast) and Loft: the floor shadow follows each photo's light.
- **Web 3D preview:** save a new one; PVD / iridescent finishes no longer flash gold while spinning.

## New in session 40: HDRIs, Web 3D preview, Studio tab

- **Studio -> Lighting:** 24 new places in three groups (Galleries, City, City at night). Pick one and set Background -> HDRI: the photo's floor sits under your pieces and their shadows land on it.
- **Studio tab:** the camera and environment lists scroll inside their boxes; drag the grip under a list for more room (the other list shrinks to one row at most). The tab never scrolls.
- **Export -> Web 3D preview** (Scenes and Forms): press it, check the size, Save web preview. Double-click the .html: drag to turn, scroll to zoom where the mouse points, right-drag to move, double-click a spot to turn round it, buttons bottom right. On a phone open it in Safari or Chrome, not inside WhatsApp / Mail.
- Known: Render with "Pieces reflect each other" turns some CAD models black (the Full Blown peg and strings): switch it off for now. iPhone opening: being fixed.

## New in session 37: big scenes, STEP / IGES, 4K / 8K

| Try | How | What you should see |
|---|---|---|
| **Big scene** | Open "Orbit test 400" (or place a few hundred forms) and orbit, zoom in and out | Smooth; close pieces look as before, far ones are drawn lighter (you shouldn't see it). |
| **STEP / IGES** | Scenes → + Model → pick a .step / .stp / .iges / .igs | It comes in at its real size in mm, with its CAD colours. The first one takes a few seconds. |
| **4K / 8K** | Export → Render: pick 4K or 8K | A bigger picture; 8K of a big scene takes about 15 s. |
| **AI's own window** | Ask Claude to "work in its own Simflate window" | A second window "Simflate · AI window 1" opens empty; the AI draws / inflates there; your window is untouched. Closing your window closes it too. |
| **AI switch** | Ask Claude to do a long job (e.g. inflate several shapes) | The AI switch opens wider and says what it's doing, with a count and a thin progress line if the AI gives one; "AI 1 ·" when it works in its own window. Click it to pause the AI everywhere. |
| **AI settings** | Cog by File / Edit (or long-press the AI switch) | One switch, "Allow AI control", and a row per AI app with Connect (or copy by hand). |
| **AI in the background** | Stay in Scenes and ask Claude to inflate something | Your tab stays put; the AI switch shows "Inflating 64%"; Inflate shows the result when you go there. Pausing pauses the run too. |
| **Developer access** | Ask Claude to look into a bug "using developer access" | A pop-up in Simflate says what it allows; only your click on Allow gives it; a red DEV mark shows by the AI switch (click to end). |
| **Undo list** | Edit → hover Undo (or right-click the undo arrow) after you and an AI have both made changes | A short flyout: You and AI columns, newest at the top. Hovering a step strikes through what else goes; click to go back to before it; Redo brings it back. |
| **AI beside you** | Keep using your window and ask Claude to switch tab or render in it | It doesn't change your view while you're working (it says so and offers its own window); it may still add things to your file. |

## New in session 36: environments, cameras, Render several, groups, undo

| Try | How | What you should see |
|---|---|---|
| **Draw** | Top bar | The first mode is now called Draw (was Draft). |
| **Bring in a form** | Scenes → + Form → Browse this computer | Pick a .simform: it joins the file and the scene. |
| **Save / bring in a scene** | Hover a scene row → download icon; **Import** at the top right | A .simscene with its forms, environments and cameras. |
| **Cameras** | Studio → + Camera; move the view; click the camera | Back to the kept view; the label top-left says the camera, or Free view once you move. Lens below. |
| **Environments** | Studio → + Environment; change the HDRI or lights; + Environment again; click the first | Each keeps its own lighting, background, floor and shadow. |
| **Several pictures** | Export → Render several: tick scenes / environments / cameras → Render | One Save, a picture per combination, named Scene - Environment - Camera. |
| **Group** | Ctrl-click two forms (tree or view) → Group (or Ctrl+G) | They hang from "Group 1" and move together. Ungroup on the group. |
| **Undo** | Move a form, change a light, Ctrl+Z / Ctrl+Y | Steps back and forward. |
| **Turn in steps** | Hold Shift while dragging a ring | 15° steps. |

## New in session 35: File overview, materials per mode, Scenes

| Try | How | What you should see |
|---|---|---|
| **File overview** | Click the project name (top left) | Drawing → Inflation → Forms → Scenes, each with its contents and size; click any of them to go there. Esc closes. |
| **A form's material** | Forms → open a form → pick another material → click Draft or another form | "You changed this form's material": Update form / Save as new form / Don't apply / Cancel. Inflate keeps its own material throughout. |
| **Scenes** | Click **Scenes** (4th tab) → **+ Form** | The form appears in the studio; add more and they line up. |
| **Place a form** | Click it (in the view or the tree) | Arrows move, rings turn, boxes size it. Or G / R / S then X / Y / Z, Enter to keep, Esc to undo. Numbers, Flat / Wall / Standing, Drop to floor and Reset under the tree. |
| **Material in a scene** | With a form picked, choose a material on the left | Only that placed form changes; the form itself doesn't. |
| **Groups** | **+ Group**, then drag a form onto it in the tree | The form hangs from the group and moves with it. |
| **Picture** | Studio tab (lights), then Export tab → Render | A picture of the scene saved where you choose. |

## New in session 33

- **Inflate tab dial:** the Inflate icon is a pressure dial. Its needle spins while a run goes (also when Claude inflates). Go to Forms or Draft during a run: when it finishes, the dial turns **green**; going back to Inflate puts it back to normal.
- **Internal weld lines while inflating** look softer (they used to be bright silver strips until the run stopped). Results unchanged.
- **Corners** (beside Smooth) stays put and greys out when Smooth is off, so you can flick Smooth on and off quickly.
- If the AI connection says another Simflate window has it: only one window can; switch it off in the other one (or close it).

## New in session 32

- **Weld styles:** turn Welds on, then **press and hold** (or right-click) the Weld button: a row of styles. **Rev A** (as shipped, the default), **Rev B** dark oxide bead with a slow rainbow drift, **Rev C** clean bright TIG, **Rev D** fused edge. Pick one; it stays picked. Judge at 1.2 mm with Show thickness on, near a corner.
- **Corners** (beside Smooth in the 3D view): radius of the outline corners from above, mm. 0 = sharp exactly as drawn, 3 = about as before, more = a clean round.
- **Fast · Rev B (held level)** in the solver list: use it when the top and bottom clamps are in different places (Fast Rev A tips the piece over there).
- **AI connection:** the **Settings cog** next to File / Edit → AI connection: the switch *Let AIs drive Simflate*, and Copy buttons for Claude Code, Claude for desktop and other apps. The **AI switch** (top right) is always there: grey when off (click → Settings), on = click to pause / resume (knob slides to the orange pause sign); its ring turns while an AI works.
- **Installer:** closes a running installed Simflate (including the one Claude for desktop starts) before installing: no more Abort / Retry / Ignore.

## New in session 31: AI connection (let an AI drive Simflate)

An AI on this computer (Claude Code, Claude for desktop, any program that speaks "MCP") can now draw, inflate, measure, take pictures and save in Simflate, using Simflate's own commands. You watch it happen in the window. Nothing goes on the internet: only programs on this laptop can connect.

**Switch it on:** click the Simflate logo → About & diagnostics → **AI connection** → *Let an AI drive Simflate* → On. It shows the address (`http://127.0.0.1:47830/mcp`), how many calls it has answered and the last one. It stays on next time you open Simflate until you switch it off.

**Claude Code** (already connected on this laptop, session 31): open Simflate with the switch on, then in any Claude Code session just ask, e.g.:
- "In Simflate, draw a 400 × 300 rectangle with a 160 mm clamp ring on both plates and an 80 mm hole in it, Gap 20, inflate it on Fast and Steel Rev B, and tell me if the ring stays within ±10 mm."
- "Go through the SVGs in D:\…\Panels, inflate each on Fast at pressure 89, save a form, and save a .simflate next to each one. Give me a table of height, volume and split risk."
- "Show me the 3D view in Zebra."
Claude asks before each new kind of command the first time; say "always allow" for Simflate. (To connect it on another computer: copy the command from the AI connection row, *copy the Claude Code command*, and paste it into a terminal.)

**Claude for desktop (already set up on this laptop, session 31):** its config has
`"mcpServers": { "simflate": { "command": "C:\Program Files\Simflate\blownsim.exe", "args": ["--mcp-stdio"] } }`
(Settings → Developer → Edit config; on this laptop the file is `%LOCALAPPDATA%\Claude-Data\claude_pzs8sxrjxfjjc\claude_desktop_config.json`, not the usual `%APPDATA%\Claude`). It's read only when Claude for desktop starts: quit it fully (system tray icon → Quit, not just closing the window) and reopen. If it reaches for screen recording instead, say "use the Simflate tools". Simflate's own program then starts with no window and passes Claude's calls to the open Simflate (which must have the switch on; for about 20 s after Simflate opens it answers "still starting"). Without the program, `"command": "node", "args": [".../scripts/simflate-mcp-stdio.mjs"]` does the same. (Not tried in Claude for desktop yet.)

**How it behaves (after the first test report):**
- **Inflate answers within about 45 s.** It finishes early once the piece stops changing (volume and height move less than 0.5 % over 30 frames: the run is stopped there and counts as settled). If it's still going, it reports how far it has got and Claude asks again. The report's slow example (Fast, Final, pressure 100, 0.15 mm, plates 50 mm) now finishes in under 3 minutes instead of running on past 10.
- **Changing settings doesn't re-run** until Claude says inflate (several changes, one run). The results say what has changed since the piece on screen was made, and Save form refuses until it has been re-run.
- **sweep** runs one setting over several values in one go and gives a table (e.g. pressure 60 / 80 / 100 on Draft: 40 s).
- Wrong arguments are refused with the allowed values (e.g. set_mode "banana").
- Pictures are 800 px; the 3D view comes as a JPEG (about 25 KB instead of 640 KB).
- **Web pages can't use it:** only programs on this laptop that send proper JSON. Every connected program drives the same window and project.

**Who is driving:** while the AI connection is on, the top bar (right) shows one two-sided switch: **AI** in a circle on the left (blue, turning while an AI works) and a **pause sign** on the right. Press it before you change anything yourself (it slides to the pause side, orange, and the AI side goes grey): the AI can still look but changes nothing, and a wait it was in ends. Press it again, or just tell the AI in chat to carry on, and it continues.

**What it can do (tools):** read everything on screen (`get_state`); draw shapes (`add_shape`: rectangles, circles, polygons, pills, weld lines, paths), change them (`set_shape`: line type, Inflate, Top / Bot / Hole, eye, size, position, rotation), delete, undo; move a row in the Shapes tree (`move_shape`, the same as dragging it; `ui_drag_row` really drags in the window); layer eyes; the weld check; inflate settings and presets; **inflate and wait until it settles**; results (height, volume, on plates, stretch, split risk, weight); heights inside any shape (`measure_heights`, e.g. a clamp ring); scrub frames and the run's history; looks (Zebra, Split risk…); pictures of the Draft board or the 3D view; save form; open / save projects by path; import SVG / DXF / DWG / .ai from a path or from SVG the AI writes itself (group names Outline, Weld, Clamp top, Clamp bottom, Clamp hole set the line types); export the drawing as SVG and the piece as OBJ / STL; list folders and write files.

**What it can't do yet:** Windows file dialogs (it uses paths instead), the installer, how the mouse / trackpad feels — check those by hand. Reference / Symmetric work but take minutes per call.

**Check it all in one go (about 35 s, or 5 min with --steel):** with Simflate open and the switch on, in a terminal in the project folder: `python scripts/mcp-validate.py` (add `--steel` for Steel Rev A and Rev B). It starts a new drawing (it refuses if yours isn't saved), draws the clamp-ring test piece, inflates, measures the ring, takes pictures, saves and reopens a project, moves rows between layers, runs a small folder batch and a sweep, exports, and prints PASS / FAIL for 18 checks. The two "real drag" checks need the testing tools: start Simflate with `SIMFLATE_MCP_DEBUG=1` (otherwise they're skipped).

**Try:** switch it on, then ask Claude Code "What's on the Simflate board?" — it should read your shapes back and describe a picture of the board.

## About & diagnostics (session 22)

- **Click or right-click the Simflate logo** (top left). The popup shows the version, what the computer is (Windows / Mac), the **file-open check** (green "fine" or red "slow": whether an antivirus would slow OpenCourant's start on this computer; it runs a few seconds after Simflate opens), whether Reference is installed, the OpenCourant release with a link to our issue #67, and **problem reports**: click one to read it, **Copy report** to email it, **Copy summary** for the version and checks, **Folder** to see the files.
- In the browser preview it only shows the version.

## To test later: Simflate 1.1.3 on a Mac (not done yet)

Installer: `D:\Gaia\Projects\Stephen Newby\Simflate pending test\Simflate_1.1.3_universal.dmg`. Built and saved, but never opened or run on a Mac. It has not gone to the client.

1. **Install on the MacBook** over 1.1.2 (choose Replace; "Open Anyway" may be needed once). Good: it opens and the logo's About & diagnostics says Mac build 4e4233a.
2. **Reference on the 500 x 300 rectangle.** Good: it runs with no warnings, about 10 minutes, and lands near 192.3 mm. Look at the shape: it should look the same as 1.1.2.
3. **Symmetric on a 300 mm square.** Good: much quicker than before, same shape.
4. **On a real Intel Mac, if we can get one:** Reference appears in the list and runs. Note the time and the chip. It has only ever run on a virtual Intel Mac (test model 28-42 minutes).
5. **Before sending to the client:** update the install note in the share folder (it still says Intel later) and add the library licence files.

## On a Mac (about 15 minutes)

Already checked by Claude, so no need to repeat: the 3D view, finishes, the live
solver and Forms behave the same in the Mac's display engine as on Windows
(same pillow, same height to 0.1 mm), and copy / paste works on the Mac
clipboard. What's left is what only a real Mac can show.

**Mac basics for this list**
- **⌘** (Command, next to the space bar) does what Ctrl does on Windows: ⌘S save, ⌘C copy, ⌘V paste, ⌘Z undo.
- **Finder** is the Mac's file explorer (the blue face in the Dock at the bottom). Downloads and Documents are in its left column.
- **Screenshot** of anything odd: ⇧⌘4 (Shift + Command + 4), then drag a box. It lands on the Desktop. Send those to Claude.
- To quit an app: ⌘Q.

**Install** — follow `How to install on a Mac.txt` in the share folder (the "Open Anyway" step the first time).
- Good: the Dock shows the blue pillow with no black square behind it, the same size as the other icons.

**Tick each one; screenshot anything that looks wrong**
1. **Opens**: Simflate opens to the Draft board; Forms holds the nine examples. Click one: it shows in 3D.
2. **Draw + inflate**: draw a rectangle, press Inflate, press play. It inflates smoothly (no stutter for more than a second).
3. **Save**: ⌘S. A Mac save window opens; save in Documents. Quit (⌘Q), reopen Simflate, File → Recent projects: your file is there and opens.
4. **Save as next revision**: File → Save as next revision. Good: a new file "… Rev B" next to the first in Finder.
5. **Import**: File → Import a DXF, an SVG and a DWG (any from `samples/` or the client's). Good: the outline appears at the right size.
6. **Export**: from Forms → Export, save each kind (KeyShot GLB, OBJ, DAE, STEP, STL, PNG) to one folder. Good: each file is there in Finder and isn't 0 KB. If KeyShot or SketchUp is on that Mac, open the GLB / DAE.
7. **Copy to Illustrator** (only if Illustrator is on that Mac): select shapes, ⌘C, paste in Illustrator (⌘V). Then the other way: copy a shape in Illustrator, ⌘V on the Draft board. If Simflate says "Include SVG Code", switch that on in Illustrator (Settings → Clipboard Handling) and copy again.
8. **Diagnostics**: click the Simflate logo top left → Copy summary, paste it into an email to Claude/Guy. It says Mac, the file-open check, and whether Reference is installed.
9. **Reference** (1.1.2 on Apple-silicon Macs, 1.1.3 on Intel Macs): pick Reference, inflate the same rectangle. Good: it runs, the bar moves, and it lands at about the same height as on Windows for the same settings (note both heights). Then Symmetric on a square. On an Intel Mac expect it to take much longer (a test model took about half an hour on a virtual Intel Mac, about 8 to 14 minutes on a virtual M1): note the time, it hasn't been tried on a real Intel Mac yet. If the Mac says the engine "can't be opened", screenshot it.
