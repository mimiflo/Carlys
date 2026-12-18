import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ISL, type Place } from './places';

interface Fly {
  t0: number;
  fT: THREE.Vector3;
  tT: THREE.Vector3;
  fP: THREE.Vector3;
  tP: THREE.Vector3;
  fZ: number;
  tZ: number;
}

/**
 * Une caméra orthographique en vue isométrique, cadrée sur toute la ville :
 * on tourne et on zoome, on clique pour s'approcher, et tant que personne n'y
 * touche, la vue se balance doucement.
 */
export function createCamera(
  canvas: HTMLCanvasElement,
  places: readonly Place[],
  portrait: boolean,
  small: boolean,
) {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -3000, 6000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minPolarAngle = 0.32;
  controls.maxPolarAngle = 1.22;
  controls.minZoom = 0.6;
  controls.maxZoom = 5;
  controls.screenSpacePanning = true;
  controls.zoomSpeed = 0.9;
  if (small) {
    // Un doigt fait défiler la page ; deux doigts tournent et zooment la ville.
    controls.touches = { ONE: null as unknown as THREE.TOUCH, TWO: THREE.TOUCH.DOLLY_ROTATE };
    canvas.style.touchAction = 'pan-y';
  }
  const az = portrait ? 0.14 : Math.PI * 0.25;
  const el = portrait ? 0.84 : 0.7;
  const R = 1600;
  let home: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
  let span: [number, number] = [1, 1];
  let frame = { half: 1, aspect: 1 };
  let fly: Fly | null = null;
  let userMoved = false;
  // Le balancement a sa propre horloge : il s'arrête sous le pointeur (on vise
  // une tour immobile) et reprend là où il s'était arrêté, sans saut.
  let held = false;
  let swayClock = 0;
  let lastNow = performance.now();
  let wpp = 1;
  controls.addEventListener('start', () => {
    userMoved = true;
    fly = null;
  });

  const place = () => {
    controls.target.set(0, 0, 0);
    camera.position.set(
      Math.sin(az) * Math.cos(el) * R,
      Math.sin(el) * R,
      Math.cos(az) * Math.cos(el) * R,
    );
    camera.zoom = 1;
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();
    const v = new THREE.Vector3();
    const bb = [1e9, -1e9, 1e9, -1e9];
    const ext = (P: Place, axis: 'x' | 'z', s: number) => {
      const half = axis === 'x' ? P.w : P.d;
      return P[axis] + s * (half !== undefined ? half / 2 + ISL : 60);
    };
    const X0 = Math.min(...places.map((P) => ext(P, 'x', -1)));
    const X1 = Math.max(...places.map((P) => ext(P, 'x', 1)));
    const Z0 = Math.min(...places.map((P) => ext(P, 'z', -1)));
    const Z1 = Math.max(...places.map((P) => ext(P, 'z', 1))) + 30;
    for (const x of [X0, X1]) {
      for (const z of [Z0, Z1]) {
        for (const yy of [0, 150]) {
          v.set(x, yy, z).applyMatrix4(camera.matrixWorldInverse);
          bb[0] = Math.min(bb[0] ?? 0, v.x);
          bb[1] = Math.max(bb[1] ?? 0, v.x);
          bb[2] = Math.min(bb[2] ?? 0, v.y);
          bb[3] = Math.max(bb[3] ?? 0, v.y);
        }
      }
    }
    const [l = 0, r = 0, b = 0, t = 0] = bb;
    // La cible se recentre sur le milieu de la ville tel que la caméra le voit.
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const off = right.multiplyScalar((l + r) / 2).add(up.multiplyScalar((b + t) / 2));
    controls.target.add(off);
    camera.position.add(off);
    camera.lookAt(controls.target);
    span = [r - l, t - b];
    home = { pos: camera.position.clone(), target: controls.target.clone() };
  };

  const applyFrustum = () => {
    camera.left = -frame.half * frame.aspect;
    camera.right = frame.half * frame.aspect;
    camera.top = frame.half;
    camera.bottom = -frame.half;
    camera.updateProjectionMatrix();
  };

  /** Recadre pour une zone de rendu de [w] × [h] pixels. */
  const fit = (w: number, h: number) => {
    if (home === null) place();
    const aspect = w / h;
    const half = Math.max(span[1] / 2 / 0.95, span[0] / 2 / aspect / 0.97);
    frame = { half, aspect };
    applyFrustum();
    controls.update();
    wpp = (half * 2) / h;
  };

  const startFly = (tT: THREE.Vector3, tP: THREE.Vector3, tZ: number, reduce: boolean) => {
    if (reduce) {
      controls.target.copy(tT);
      camera.position.copy(tP);
      camera.zoom = tZ;
      camera.updateProjectionMatrix();
      return;
    }
    fly = {
      t0: performance.now(),
      fT: controls.target.clone(),
      tT,
      fP: camera.position.clone(),
      tP,
      fZ: camera.zoom,
      tZ,
    };
  };

  /** Vole vers [target] (zoom ×1,9), ou revient à la vue d'ensemble. */
  const focus = (target: THREE.Vector3 | null, reduce: boolean) => {
    if (home === null) return;
    if (target === null) {
      userMoved = false;
      startFly(home.target.clone(), home.pos.clone(), 1, reduce);
      return;
    }
    const toT = new THREE.Vector3(target.x, 30, target.z);
    const toP = camera.position.clone().add(toT.clone().sub(controls.target));
    startFly(toT, toP, 1.9, reduce);
  };

  const zoom = (factor: number, reduce: boolean) => {
    const to = Math.min(controls.maxZoom, Math.max(controls.minZoom, camera.zoom * factor));
    startFly(controls.target.clone(), camera.position.clone(), to, reduce);
  };

  let lastZoom = -1;
  /** Un pas de la boucle ; rend vrai si le zoom a changé (étiquettes à remettre à l'échelle). */
  const update = (now: number, animate: boolean, idle: boolean): boolean => {
    const dt = now - lastNow;
    lastNow = now;
    if (animate && idle && !userMoved && !held && fly === null && home !== null) {
      swayClock += dt;
      const a = az + Math.sin(swayClock / 9000) * 0.06;
      camera.position
        .set(Math.sin(a) * Math.cos(el) * R, Math.sin(el) * R, Math.cos(a) * Math.cos(el) * R)
        .add(controls.target);
      camera.lookAt(controls.target);
    }
    if (fly !== null) {
      const k = Math.min(1, (now - fly.t0) / 950);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      controls.target.lerpVectors(fly.fT, fly.tT, e);
      camera.position.lerpVectors(fly.fP, fly.tP, e);
      camera.zoom = fly.fZ + (fly.tZ - fly.fZ) * e;
      camera.updateProjectionMatrix();
      if (k >= 1) fly = null;
    }
    controls.update();
    if (lastZoom === camera.zoom) return false;
    lastZoom = camera.zoom;
    return true;
  };

  return {
    camera,
    controls,
    fit,
    focus,
    zoom,
    update,
    /** Unités du monde par pixel à zoom 1. */
    wpp: () => wpp,
    /** Le pointeur survole la ville : elle cesse de se balancer. */
    hold: (value: boolean) => {
      held = value;
    },
    dispose: () => controls.dispose(),
  };
}

export type CityCamera = ReturnType<typeof createCamera>;
