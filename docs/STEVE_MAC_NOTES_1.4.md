# Simflate 1.4 on the Mac: notes for Steve (draft)

Simflate 1.4 runs on the Mac as on Windows. What it does:

- **Draw and inflate** flat pieces, as in 1.x.
- **3D solids**: boxes, prisms, pyramids and polyhedra, or a closed solid from
  another program. Set rigid panels and edges, inflate, and get flat patterns
  (DXF / SVG) to cut.
- **SketchUp, both ways**:
  - Copy a group or component in SketchUp, then press **Cmd+V** in Simflate's
    3D view: it comes in as a solid.
  - Open a **.skp** file as a solid (3D view, Import).
  - Save forms, scenes and solids as native **.skp** files (SketchUp 2021 and later).
- Pictures, scenes, KeyShot / Rhino / STEP / STL exports as on Windows.

Good to know:

- SketchUp files need an **Apple silicon Mac** (M1 and later): SketchUp's own
  Mac toolkit has no Intel version. On an Intel Mac, Simflate saves SketchUp's
  .dae format instead, and SketchUp paste and .skp opening are not available.
- The solid must be closed with flat faces (in SketchUp, Entity Info says
  "Solid Group"). Faces with holes are not supported yet.
- Install: open the .dmg and drag Simflate to Applications. The first time,
  right-click Simflate and choose Open (it is not from the App Store).
