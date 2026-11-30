// Web 3D preview: every copy of one form in one finish drawn together
// (session 40, Guy: "a duplicate is saved once, then spawned into space").
//
// One instanced mesh per detail level. Before each frame every copy is put on
// the level that suits its size on screen (as viewer/detail.ts FormLOD does for
// one copy), and copies outside the view are left out. A scene of 385 forms in
// five shapes is then about 20 draws instead of 385.

import * as THREE from 'three';

/** About this many triangles per pixel of a copy's height on screen, squared (as FormLOD). */
const TRIS_PER_PX2 = 0.15;

const _s = new THREE.Sphere();

export class InstancedForm extends THREE.Group {
  private readonly meshes: THREE.InstancedMesh[];
  private readonly tris: number[];
  private readonly mats: THREE.Matrix4[];
  private readonly centres: THREE.Vector3[];
  private readonly radii: number[];

  /** Baked shadows: where each copy's points start (session 49); one slot per drawn copy. */
  private readonly bases: number[] | null;
  private readonly slots: (THREE.InstancedBufferAttribute | null)[];

  constructor(levels: THREE.BufferGeometry[], material: THREE.Material, matrices: THREE.Matrix4[], bases?: number[]) {
    super();
    this.mats = matrices;
    this.bases = bases ?? null;
    const g = levels[0];
    if (!g.boundingSphere) g.computeBoundingSphere();
    const bs = g.boundingSphere!;
    this.centres = matrices.map((m) => bs.center.clone().applyMatrix4(m));
    this.radii = matrices.map((m) => bs.radius * m.getMaxScaleOnAxis());
    this.tris = levels.map((l) => (l.index ? l.index.count / 3 : l.getAttribute('position').count / 3));
    this.slots = [];
    this.meshes = levels.map((l) => {
      let geo = l;
      let slot: THREE.InstancedBufferAttribute | null = null;
      if (this.bases) {
        // Its own geometry (the points shared) to carry the copies' starts.
        geo = new THREE.BufferGeometry();
        for (const [name, a] of Object.entries(l.attributes)) geo.setAttribute(name, a);
        geo.setIndex(l.index);
        geo.boundingBox = l.boundingBox;
        geo.boundingSphere = l.boundingSphere;
        slot = new THREE.InstancedBufferAttribute(new Float32Array(matrices.length), 1);
        geo.setAttribute('shadeInst', slot);
      }
      this.slots.push(slot);
      const im = new THREE.InstancedMesh(geo, material, matrices.length);
      im.count = 0;
      im.frustumCulled = false; // copies are culled one by one below
      this.add(im);
      return im;
    });
    // Picking (double-click) and fitting see every copy at full detail.
    const full = this.meshes[0];
    matrices.forEach((m, i) => {
      full.setMatrixAt(i, m);
      if (this.slots[0]) this.slots[0].setX(i, this.bases![i]);
    });
    full.count = matrices.length;
    full.computeBoundingSphere();
  }

  /** Sort the copies onto their levels for this view. */
  update(camera: THREE.PerspectiveCamera, frustum: THREE.Frustum, heightPx: number) {
    for (const m of this.meshes) m.count = 0;
    const k = (heightPx * camera.zoom) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const last = this.meshes.length - 1;
    for (let i = 0; i < this.mats.length; i++) {
      const c = this.centres[i];
      const r = this.radii[i];
      if (!frustum.intersectsSphere(_s.set(c, r))) continue;
      const d = Math.max(c.distanceTo(camera.position) - r, 1e-3);
      const px = ((2 * r) / d) * k;
      const want = px * px * TRIS_PER_PX2;
      let lv = last;
      while (lv > 0 && this.tris[lv] < want) lv--;
      const m = this.meshes[lv];
      this.slots[lv]?.setX(m.count, this.bases![i]);
      m.setMatrixAt(m.count++, this.mats[i]);
    }
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
    for (const s of this.slots) if (s) s.needsUpdate = true;
  }
}
