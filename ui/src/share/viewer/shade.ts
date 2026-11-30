// Web 3D preview: the shadows baked at export (session 49, Guy), one byte a
// point of every piece. They are put in one long picture (a row of points after
// another), and each piece's material reads its own points' bytes by number and
// darkens its colour by them: no shadow maps in the viewer, so it turns as fast
// as without.

import * as THREE from 'three';
import type { SharePackage } from '../format';

const W = 4096;

export interface ShadeSheet {
  tex: THREE.DataTexture;
  /** Where each node's points start in it (-1: none baked). */
  bases: number[];
}

/** All the nodes' baked shadows in one picture, or null when none are. */
export function shadeSheet(pkg: SharePackage, bin: Uint8Array): ShadeSheet | null {
  const bases: number[] = [];
  let total = 0;
  for (const n of pkg.nodes) {
    if (!n.shade) {
      bases.push(-1);
      continue;
    }
    bases.push(total);
    total += pkg.geoms[n.geom].count;
  }
  if (!total) return null;
  const H = Math.ceil(total / W);
  const data = new Uint8Array(W * H).fill(255);
  pkg.nodes.forEach((n, i) => {
    if (!n.shade) return;
    const steps = bin.subarray(n.shade.at, n.shade.at + n.shade.len);
    let v = 0;
    const at = bases[i];
    for (let k = 0; k < steps.length; k++) {
      v = (v + steps[k]) & 255;
      data[at + k] = v;
    }
  });
  const tex = new THREE.DataTexture(data, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return { tex, bases };
}

/** A copy of the material that darkens by the baked shadows: from `base` on (one piece),
 *  or from each copy's own start (instanced: the `shadeInst` attribute). */
export function shadedMaterial(m: THREE.Material, sheet: ShadeSheet, base: number): THREE.Material {
  const c = m.clone();
  c.defines = { ...m.defines }; // copy() resets a physical material's defines (s53)
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey;
  const uniforms = { shadeTex: { value: sheet.tex }, shadeBase: { value: base }, shadeW: { value: W } };
  c.onBeforeCompile = (sh, r) => {
    prev.call(c, sh, r);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace(
      'void main() {',
      `uniform sampler2D shadeTex;
      uniform float shadeBase;
      uniform float shadeW;
      #ifdef USE_INSTANCING
        attribute float shadeInst;
      #endif
      varying float vShade;
      void main() {
        {
          float sid = shadeBase + float(gl_VertexID);
          #ifdef USE_INSTANCING
            sid += shadeInst;
          #endif
          vShade = texelFetch(shadeTex, ivec2(int(mod(sid, shadeW)), int(floor(sid / shadeW))), 0).r;
        }`,
    );
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'varying float vShade;\nvoid main() {');
    // The light share darkens the light itself (before the picture's tone and colour steps), as the app does.
    if (sh.fragmentShader.includes('#include <tonemapping_fragment>')) sh.fragmentShader = sh.fragmentShader.replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb *= vShade;\n#include <tonemapping_fragment>');
    else sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb *= vShade;');
  };
  c.customProgramCacheKey = () => `${prevKey.call(m)}|shade`;
  return c;
}
