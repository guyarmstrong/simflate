// The picked item's extent, KeyShot style (session 51, Guy): a thin light-orange line
// a little way outside its silhouette, so a click on one ring panel shows the whole
// group it belongs to, without tinting the item or covering its edges (the material
// is judged with it picked). Drawn over the view after the scene: the picked meshes
// go into a mask (a layer of their own, flat white, no depth test so hidden parts
// count), then a screen pass draws the line just outside the mask's edge. Pictures
// and exports render on their own and never call this, so it stays out of them.

import * as THREE from 'three';

const LAYER = 30;
// Light, soft orange (Guy, s51: the material is judged with the item picked, so the
// line must not tint it or sit on its edges).
const COLOUR = new THREE.Color('#ffc27a');

// A thin line set off the silhouette by a small gap: nothing drawn on the item or
// its edge. dist = how far (px) the nearest masked pixel is, found on 16 directions.
const FRAG = /* glsl */ `
uniform sampler2D mask;
uniform vec2 texel;
uniform vec3 colour;
uniform float gap;
uniform float line;
varying vec2 vUv;
void main() {
  if (texture2D(mask, vUv).r > 0.5) discard;
  float reach = gap + line + 1.0;
  float dist = 1e3;
  for (int r = 1; r <= 8; r++) {
    float d = reach * float(r) / 8.0;
    for (int k = 0; k < 16; k++) {
      float a = float(k) * 0.39269908;
      if (texture2D(mask, vUv + vec2(cos(a), sin(a)) * texel * d).r > 0.5) dist = min(dist, d);
    }
  }
  // Clear inside the gap, the line from gap to gap + line, soft at both edges.
  float a = smoothstep(gap - 0.5, gap + 0.5, dist) * (1.0 - smoothstep(gap + line - 0.5, gap + line + 0.5, dist));
  if (a < 0.02) discard;
  gl_FragColor = vec4(colour, a * 0.9);
}`;

export class SelectionOutline {
  private rt = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private flat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  private marked: THREE.Object3D[] = [];
  private size = new THREE.Vector2();

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      uniforms: { mask: { value: this.rt.texture }, texel: { value: new THREE.Vector2() }, colour: { value: COLOUR }, gap: { value: 3 }, line: { value: 1.5 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat));
  }

  /** What to outline (null: nothing; several: everything picked). Only meshes are marked (not label frames or lines). */
  set(target: THREE.Object3D | THREE.Object3D[] | null) {
    for (const o of this.marked) o.layers.disable(LAYER);
    this.marked = [];
    const all = Array.isArray(target) ? target : target ? [target] : [];
    for (const t of all) t.traverse((o) => {
      // Hidden ones too: a form's detail levels swap meshes as the camera moves.
      if ((o as THREE.Mesh).isMesh) {
        o.layers.enable(LAYER);
        this.marked.push(o);
      }
    });
  }

  get active() {
    return this.marked.length > 0;
  }

  /** Over what the renderer just drew on screen. */
  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    if (!this.marked.length) return;
    renderer.getDrawingBufferSize(this.size);
    if (this.rt.width !== this.size.x || this.rt.height !== this.size.y) this.rt.setSize(this.size.x, this.size.y);
    const pr = renderer.getPixelRatio();
    this.mat.uniforms.texel.value.set(1 / this.size.x, 1 / this.size.y);
    // In screen pixels: a 2 px gap, a 1.5 px line, at any pixel ratio.
    this.mat.uniforms.gap.value = 2 * pr;
    this.mat.uniforms.line.value = 1.5 * pr;
    // The mask: only the marked meshes, flat white, on black.
    const was = { target: renderer.getRenderTarget(), auto: renderer.autoClear, bg: scene.background, over: scene.overrideMaterial, layers: camera.layers.mask, shadows: renderer.shadowMap.autoUpdate, alpha: renderer.getClearAlpha() };
    const clear = renderer.getClearColor(new THREE.Color());
    renderer.shadowMap.autoUpdate = false;
    scene.background = null;
    scene.overrideMaterial = this.flat;
    camera.layers.set(LAYER);
    renderer.setRenderTarget(this.rt);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, false, false);
    renderer.render(scene, camera);
    // Back as it was, then the glow over the screen.
    camera.layers.mask = was.layers;
    scene.overrideMaterial = was.over;
    scene.background = was.bg;
    renderer.setClearColor(clear, was.alpha);
    renderer.setRenderTarget(was.target);
    renderer.shadowMap.autoUpdate = was.shadows;
    renderer.autoClear = false;
    renderer.render(this.quadScene, this.quadCam);
    renderer.autoClear = was.auto;
  }

  dispose() {
    this.set(null);
    this.rt.dispose();
    this.flat.dispose();
    this.mat.dispose();
  }
}
