// The 3D import popup's picture (Guy, s66): a small viewport that turns
// (left drag), pans (right drag) and zooms (wheel), with a Fit button that
// goes back to the iso view. Items take their chosen type's colour; the one
// under the pointer (here or in the list) shows blue.

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Maximize } from 'lucide-react';
import { faceTriangles } from '../model/bodies';
import type { ImportChoice, ImportItem } from '../model/import3d';

const FILL: Record<ImportChoice, number | null> = { inflate: 0x4a525c, rigid: 0xf2d43f, construction: null, leave: null };
const EDGE: Record<ImportChoice, number> = { inflate: 0xeef1f4, rigid: 0xf2d43f, construction: 0x8a929c, leave: 0x3a3f46 };
const HOT = 0x7cc4ff;

interface Part {
  key: string;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  edges: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial | THREE.LineDashedMaterial>;
  dashed: THREE.LineSegments<THREE.BufferGeometry, THREE.LineDashedMaterial>;
}

export function ImportPreview3D({ items, choice, hover, onHover }: { items: ImportItem[]; choice: (it: ImportItem) => ImportChoice; hover: string | null; onHover: (k: string | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ parts: Part[]; fit: () => void; draw: () => void } | null>(null);
  const hoverCb = useRef(onHover);
  hoverCb.current = onHover;

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x08090b);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334050, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(0.6, -1, 1.4);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(30, 1, 1, 1e6);
    camera.up.set(0, 0, 1);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    controls.enableDamping = true;
    controls.dampingFactor = 0.15;

    const parts: Part[] = items.map((it) => {
      const tri = it.faces.flatMap(faceTriangles).flat();
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(tri.flat(), 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, transparent: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
      mesh.userData.key = it.key;
      const seg: number[] = [];
      for (const f of it.faces) for (const loop of [f.o, ...(f.h ?? [])]) loop.forEach((p, i) => seg.push(...p, ...loop[(i + 1) % loop.length]));
      for (const [a, b] of it.lines) seg.push(...a, ...b);
      const lg = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
      const edges = new THREE.LineSegments(lg, new THREE.LineBasicMaterial());
      const dashed = new THREE.LineSegments(lg, new THREE.LineDashedMaterial({ dashSize: 1, gapSize: 1 }));
      dashed.computeLineDistances();
      scene.add(mesh, edges, dashed);
      return { key: it.key, mesh, edges, dashed };
    });

    // Bounding sphere of everything, for Fit and dash lengths.
    const box = new THREE.Box3();
    for (const p of parts) box.expandByObject(p.edges);
    const sphere = box.isEmpty() ? new THREE.Sphere(new THREE.Vector3(), 500) : box.getBoundingSphere(new THREE.Sphere());
    const r = Math.max(sphere.radius, 1);
    for (const p of parts) {
      p.dashed.material.dashSize = r / 60;
      p.dashed.material.gapSize = r / 60;
    }
    camera.near = r / 100;
    camera.far = r * 100;
    camera.updateProjectionMatrix();

    const draw = () => renderer.render(scene, camera);
    // Iso: from the front right and above, as SketchUp's Iso.
    const fit = () => {
      const d = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.1;
      const dir = new THREE.Vector3(1, -1, 0.9).normalize();
      controls.target.copy(sphere.center);
      camera.position.copy(sphere.center).addScaledVector(dir, d);
      controls.update();
    };

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    fit();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    // Hover in the picture: the face under the pointer.
    const ray = new THREE.Raycaster();
    const onMove = (e: PointerEvent) => {
      if (e.buttons) return;
      const b = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), camera);
      const hit = ray.intersectObjects(parts.map((p) => p.mesh).filter((m) => m.visible))[0];
      hoverCb.current(hit ? (hit.object.userData.key as string) : null);
    };
    const onLeave = () => hoverCb.current(null);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerleave', onLeave);

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      controls.update();
      draw();
    };
    loop();
    api.current = { parts, fit, draw };
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      for (const p of parts) {
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        p.edges.geometry.dispose();
        p.edges.material.dispose();
        p.dashed.material.dispose();
      }
      renderer.dispose();
      el.removeChild(renderer.domElement);
      api.current = null;
    };
  }, [items]);

  // Colours follow the choices and the hover.
  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const byKey = new Map(items.map((it) => [it.key, it]));
    for (const p of a.parts) {
      const it = byKey.get(p.key);
      if (!it) continue;
      const c = choice(it);
      const hot = hover === p.key;
      const fill = FILL[c];
      p.mesh.visible = fill !== null || hot;
      p.mesh.material.color.setHex(hot ? HOT : fill ?? 0);
      p.mesh.material.opacity = hot ? 0.35 : c === 'rigid' ? 0.3 : 0.85;
      p.mesh.material.depthWrite = c === 'inflate' && !hot;
      const dash = c === 'construction' || c === 'leave';
      p.edges.visible = !dash || hot;
      p.dashed.visible = dash && !hot;
      p.edges.material.color.setHex(hot ? HOT : EDGE[c]);
      p.dashed.material.color.setHex(EDGE[c]);
    }
  });

  return (
    <div className="i3-view" ref={host}>
      <button className="icon-btn i3-fit" title="Fit: back to the iso view of everything" onClick={() => api.current?.fit()} data-testid="i3-fit">
        <Maximize size={15} />
      </button>
    </div>
  );
}
