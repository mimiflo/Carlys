import * as THREE from 'three';
import { type CityCallbacks } from './city';

/** Survol et clic : le rayon touche une tour (son id) ou un monument (`svc:<clé>`). */
export function bindPointer(
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
  pickables: THREE.Object3D[],
  callbacks: CityCallbacks,
  hold: (value: boolean) => void,
): () => void {
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hit = (ev: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const found = ray.intersectObjects(pickables, false)[0];
    if (found === undefined) return null;
    const data = found.object.userData as { id?: string; svc?: string };
    const id = data.id ?? (data.svc === undefined ? null : `svc:${data.svc}`);
    return id === null ? null : { id, x: ev.clientX - r.left, y: ev.clientY - r.top };
  };
  let down: { x: number; y: number } | null = null;
  let hovered: string | null = null;
  const onDown = (e: PointerEvent) => {
    down = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: PointerEvent) => {
    if (down !== null && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) {
      const h = hit(e);
      if (h !== null) callbacks.onSelect(h.id);
    }
    down = null;
  };
  const onMove = (e: PointerEvent) => {
    hold(true);
    if (e.buttons) return;
    const h = hit(e);
    canvas.style.cursor = h ? 'pointer' : '';
    if ((h?.id ?? null) !== hovered || h !== null) {
      hovered = h?.id ?? null;
      callbacks.onHover(h);
    }
  };
  const onLeave = () => {
    hold(false);
    hovered = null;
    callbacks.onHover(null);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  return () => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerleave', onLeave);
  };
}
