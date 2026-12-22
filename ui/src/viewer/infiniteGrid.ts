// One floor grid for every 3D view (Guy, s57): endless, fading into the
// distance, drawn on the floor (z = 0, Z up). Fine lines every `cell` mm,
// stronger every ten. The plane follows the camera, so it never ends.
import * as THREE from 'three';

export interface InfiniteGrid extends THREE.Mesh {
  /** Fine line spacing, mm. */
  setCell(cell: number): void;
}

export function makeInfiniteGrid(cell = 50, minor = 0x262b32, major = 0x3a414b): InfiniteGrid {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uCell: { value: cell },
      uMinor: { value: new THREE.Color(minor) },
      uMajor: { value: new THREE.Color(major) },
      uSize: { value: 1e5 },
    },
    vertexShader: /* glsl */ `
      uniform float uSize;
      varying vec3 vWorld;
      void main() {
        vec3 p = vec3(position.xy * uSize + cameraPosition.xy, 0.0);
        vWorld = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uCell;
      uniform vec3 uMinor;
      uniform vec3 uMajor;
      varying vec3 vWorld;
      float lines(vec2 p, float cell) {
        vec2 c = p / cell;
        vec2 d = fwidth(c);
        vec2 g = abs(fract(c - 0.5) - 0.5) / max(d, vec2(1e-6));
        float l = 1.0 - min(min(g.x, g.y), 1.0);
        // Cells smaller than a few pixels fade out instead of shimmering.
        return l * (1.0 - smoothstep(0.25, 0.6, max(d.x, d.y)));
      }
      void main() {
        float fine = lines(vWorld.xy, uCell);
        float big = lines(vWorld.xy, uCell * 10.0);
        float dist = length(vWorld.xy - cameraPosition.xy);
        float reach = max(abs(cameraPosition.z) * 8.0, uCell * 40.0);
        float fade = 1.0 - smoothstep(reach * 0.25, reach, dist);
        float a = max(fine, big) * fade;
        if (a < 0.01) discard;
        gl_FragColor = vec4(mix(uMinor, uMajor, big), a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    extensions: { derivatives: true } as unknown as THREE.ShaderMaterial['extensions'],
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat) as unknown as InfiniteGrid;
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.setCell = (c: number) => {
    mat.uniforms.uCell.value = c;
  };
  return mesh;
}
