// Web 3D preview: a packed material recipe made into the same three.js
// material the app draws (the app tags each material it makes with its
// recipe in `userData.share`; the viewer calls this).

import * as THREE from 'three';
import { applyLook, createMaterials } from '../viewer/materials';
import { buildLibMaterial } from '../viewer/matLibrary';
import { labelMaterial } from '../viewer/labels';
import type { ShareMaterial } from './format';

export function makeMaterial(r: ShareMaterial): THREE.Material {
  if (r.t === 'look') {
    const mats = createMaterials();
    const f = r.finish;
    const material = r.material
      ? buildLibMaterial({ ...r.material, welds: r.welds }, undefined, mats.tig, r.span)
      : f
        ? applyLook(mats, f.look, { pvd: f.pvdColor, beetleFace: f.beetleFace, beetleEdge: f.beetleEdge }, r.welds, f.finishOpts, r.span).material
        : mats.metal;
    mats.tig.tigFillet.value = r.fillet;
    mats.tig.tigThick.value = r.thick;
    mats.overlay.uniforms.zRange.value.set(r.zRange[0], r.zRange[1]);
    return material;
  }
  if (r.t === 'label') return labelMaterial(r.label);
  const m = new THREE.MeshStandardMaterial({
    color: new THREE.Color(r.color),
    metalness: r.metalness,
    roughness: r.roughness,
    opacity: r.opacity,
    transparent: r.opacity < 1,
    side: r.side as THREE.Side,
    vertexColors: !!r.vertexColors,
  });
  if (r.emissive) m.emissive = new THREE.Color(r.emissive);
  if (r.map) {
    const t = new THREE.TextureLoader().load(r.map);
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false;
    m.map = t;
  }
  return m;
}
