// Animated GLB of the inflation (session 45): the sheet with one morph target
// per frame, blended frame to frame by its weights, so Blender, web viewers
// and anything that plays glTF animation show it inflating. Metres, Y up
// (glTF's rules); the finish baked in when textures are packaged.

import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { bakedMaterials, safeTangents, type FinishState } from './keyshot';
import { normals } from './files';
import type { BakedMaps } from './bake';

export async function buildAnimatedGlb(
  name: string,
  frames: Float32Array[],
  indices: Uint32Array,
  uv: Float32Array,
  fps: number,
  maps: BakedMaps | null,
  finish: Pick<FinishState, 'look' | 'opts'>,
): Promise<ArrayBuffer> {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(frames[0].slice(), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals(frames[0], indices), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  // Every later frame as a target (whole positions and normals; the exporter stores the differences).
  g.morphAttributes.position = frames.slice(1).map((f) => new THREE.BufferAttribute(f, 3));
  g.morphAttributes.normal = frames.slice(1).map((f) => new THREE.BufferAttribute(normals(f, indices), 3));
  if (maps) safeTangents(g);

  const material = bakedMaterials(maps, finish)(maps?.finish ?? 'Stainless');
  const mesh = new THREE.Mesh(g, material);
  // Its own name (the animation finds it by name; the group above carries the form's).
  mesh.name = `${name.replace(/[^\w]+/g, '_') || 'Simflate_form'}_sheet`;
  mesh.updateMorphTargets();

  // Weights: frame k shows target k - 1 at full strength, blending linearly to the next.
  const targets = frames.length - 1;
  const times: number[] = [];
  const values: number[] = [];
  for (let k = 0; k < frames.length; k++) {
    times.push(k / fps);
    for (let t = 0; t < targets; t++) values.push(t === k - 1 ? 1 : 0);
  }
  const clip = new THREE.AnimationClip('Inflate', -1, [new THREE.NumberKeyframeTrack(`${mesh.name}.morphTargetInfluences`, times, values)]);

  // glTF: metres, Y up. Our world is millimetres, Z up.
  const root = new THREE.Group();
  root.name = name;
  root.scale.setScalar(0.001);
  root.rotation.x = -Math.PI / 2;
  root.add(mesh);
  const scene = new THREE.Scene();
  scene.add(root);
  const out = (await new GLTFExporter().parseAsync(scene, { binary: true, animations: [clip], maxTextureSize: 4096 })) as ArrayBuffer;
  g.dispose();
  material.dispose();
  return out;
}
