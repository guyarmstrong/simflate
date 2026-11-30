import * as THREE from 'three';

/**
 * HDRI background with a real floor (KeyShot's "ground projection"; the idea of
 * three's GroundedSkybox, Z-up and read from our turned, tinted HDRI cube).
 *
 * A plain HDRI background has its floor at infinity, so floor shadows float at
 * the horizon. Here the lower half of the dome is pressed flat onto z = 0 at
 * the height the photo was taken from, so the gallery or street floor lies
 * under the pieces and their shadows sit on it.
 *
 * Drawn like a sky (always at the far plane, never clipped, never in front of
 * a piece); Background blur reads a softer mip of the cube.
 */

/** About where Poly Haven's cameras stand (mm). */
export const HDRI_CAMERA_HEIGHT = 1650;

const vert = /* glsl */ `
attribute vec3 dir;
varying vec3 vDir;
void main() {
  vDir = dir;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  p.z = p.w * 0.99999; // at the far plane: behind everything, never clipped
  gl_Position = p;
}`;

const frag = /* glsl */ `
uniform samplerCube tCube;
uniform float uLod;
varying vec3 vDir;
void main() {
  gl_FragColor = vec4(textureLod(tCube, normalize(vDir), uLod).rgb, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** The dome around (0, 0, 0) with its floor at z = 0; place it under the pieces with `position`.
 *  `room` (mm, session 41): the photo's walls stand upright this far from where
 *  it was taken (a floor disc inside a round wall), so they don't lean as the
 *  view moves and the wall's foot isn't smeared onto the floor. 0 = the old
 *  dome (floor blending into a far sphere). */
export function groundSky(cube: THREE.CubeTexture | THREE.Texture, height = HDRI_CAMERA_HEIGHT, radius = 200000, room = 0): THREE.Mesh {
  const geo = new THREE.SphereGeometry(radius, room > 0 ? 256 : 128, room > 0 ? 128 : 64);
  const pos = geo.getAttribute('position');
  const dirs = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const y1 = (-height * 3) / 2;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Sphere is Y-up; the room is Z-up: (x, y, z) → (x, -z, y).
    const zUp = new THREE.Vector3(v.x, -v.z, v.y);
    zUp.toArray(dirs, i * 3);
    if (room > 0) {
      // Out from the camera point to the floor or the wall, whichever comes first.
      const d = zUp.clone().normalize();
      const across = Math.hypot(d.x, d.y);
      const tWall = across > 1e-6 ? room / across : Infinity;
      const tFloor = d.z < -1e-6 ? height / -d.z : Infinity;
      const t = Math.min(tWall, tFloor, radius);
      zUp.copy(d).multiplyScalar(t);
    } else if (zUp.z < 0) {
      // Below the horizon: flatten onto the floor (smoothly into the sphere).
      const f = zUp.z < y1 ? -height / zUp.z : 1 - (zUp.z * zUp.z) / (3 * y1 * y1);
      zUp.multiplyScalar(f);
    }
    zUp.z += height;
    pos.setXYZ(i, zUp.x, zUp.y, zUp.z);
  }
  geo.setAttribute('dir', new THREE.BufferAttribute(dirs, 3));
  geo.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    uniforms: { tCube: { value: cube }, uLod: { value: 0 } },
    vertexShader: vert,
    fragmentShader: frag,
    side: THREE.BackSide,
    // A backdrop: drawn first and never tested against anything (with a big
    // scene's depth range the far-plane trick alone let it cover the pieces).
    depthWrite: false,
    depthTest: false,
    toneMapped: true,
  });
  // Behind anything standing on the floor (no stripes where they meet).
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = 2;
  mat.polygonOffsetUnits = 8;
  const m = new THREE.Mesh(geo, mat);
  m.name = 'ground-sky';
  m.frustumCulled = false;
  m.renderOrder = -1000;
  m.castShadow = m.receiveShadow = false;
  m.raycast = () => {};
  return m;
}

/** Background blur 0 … 1 → mip level on a 512 cube (0 sharp, gentle at first). */
export const skyLod = (blur: number) => 8 * Math.min(1, Math.max(0, blur)) ** 2;
