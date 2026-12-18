import { type TrafficEvent } from '@carlys/api-contracts';
import * as THREE from 'three';
import { type Ambiance } from './ambiances';
import { createBase } from './base';
import { buildBridges, buildLamps } from './bridges';
import { createCamera } from './camera';
import { type CityData } from './city-data';
import { disposeScene } from './dispose';
import { buildIslands } from './islands';
import { buildLabels } from './city-labels';
import { createLabels } from './labels';
import { buildLandmarks } from './landmarks';
import { type DistrictLayout, isDistrict, layoutDistrict } from './districts';
import { createLighting } from './lighting';
import { createMaterials } from './materials';
import { createPackets, createWaves } from './packets';
import { createPlayer } from './player';
import { bindPointer } from './pointer';
import { APPLIS, type Appli, placesFor } from './places';
import { type Spots } from './plans';
import { createPost } from './post';
import { createSelection } from './selection';
import { type Beacon, buildTowers } from './towers';
import { routeModules } from './traffic-routes';
import { buildTrees } from './trees';
import { type TextureName } from './textures';
import { buildWater } from './water';

export interface CityCallbacks {
  /** Avancement du chargement des textures, en pour cent. */
  onProgress(percent: number): void;
  /** Le pointeur survole une tour ou un service (coordonnées dans le canevas), ou plus rien. */
  onHover(hit: { id: string; x: number; y: number } | null): void;
  /** Un clic choisit une tour, un service (`svc:<clé>`), ou rien. */
  onSelect(id: string | null): void;
}

export interface CityOptions extends CityCallbacks {
  canvas: HTMLCanvasElement;
  host: HTMLElement;
  data: CityData;
  ambiance: Ambiance;
  reducedMotion: boolean;
  fontFamily: string;
  textureUrl: (name: TextureName) => string;
}

export interface City {
  setAmbiance(ambiance: Ambiance): void;
  setReducedMotion(reduce: boolean): void;
  /** Fait vivre un évènement réel dans la ville, après [delayMs]. */
  play(event: TrafficEvent, delayMs: number): void;
  select(id: string | null): void;
  zoom(factor: number): void;
  dispose(): void;
}

/** Construit la ville dans [canvas] et la fait vivre. Lève une erreur sans WebGL. */
export function createCity(options: CityOptions): City {
  const { canvas, host, data } = options;
  const small =
    (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) ||
    host.clientWidth < 760;
  const portrait = host.clientHeight > host.clientWidth * 1.05;
  const PL = placesFor(portrait);
  const manager = new THREE.LoadingManager();
  let shadowDirty = 3;
  manager.onProgress = (_url, done, total) => options.onProgress(Math.round((done / total) * 100));
  manager.onLoad = () => {
    options.onProgress(100);
    shadowDirty = 2;
  };
  const ctx = createBase(canvas, PL, { portrait, small, manager, textureUrl: options.textureUrl });
  const mats = createMaterials(ctx);

  const maxLines = Math.max(1, ...data.modules.map((m) => m.lignes));
  const layouts: Partial<Record<Appli, DistrictLayout>> = {};
  for (const app of APPLIS) {
    const P = PL[app];
    if (isDistrict(P)) {
      layouts[app] = layoutDistrict(
        P,
        data.modules.filter((m) => m.appli === app),
        maxLines,
        ctx.rnd,
      );
    }
  }
  const spots: Spots = { lamps: [], trees: [] };
  const pickables: THREE.Object3D[] = [];
  const beacons: Beacon[] = [];
  buildIslands(ctx, mats, layouts, spots);
  const buildings = buildTowers(ctx, mats, layouts, pickables, beacons);
  const landmarks = buildLandmarks(ctx, mats, pickables, beacons);
  const labels = createLabels(ctx, options.fontFamily);
  buildLabels(ctx, labels, buildings);
  const roads = buildBridges(ctx, mats, spots);
  const lamps = buildLamps(ctx, mats, spots);
  buildTrees(ctx, Object.values(roads), spots);
  const packets = createPackets(ctx, roads);
  const waves = createWaves(ctx);
  const selection = createSelection(ctx, data, buildings);
  const water = buildWater(ctx);
  // Tous les autres matériaux standard reçoivent l'ombre des nuages.
  ctx.world.traverse((o) => {
    const material = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    for (const m of material === undefined ? [] : [material].flat()) {
      if (m instanceof THREE.MeshStandardMaterial && !ctx.patched.has(m)) ctx.patch(m, 'std');
    }
  });

  const view = createCamera(canvas, Object.values(PL), portrait, small);
  const post = createPost(ctx, view.camera, water);
  let reflections = post.composer !== null;
  const lighting = createLighting(ctx);
  const targets = {
    water,
    ...lamps,
    ...landmarks,
    glassMats: mats.glassMats,
    bloom: () => post.bloom,
    reflections: () => reflections,
    hdr: post.hdr,
  };
  let reduce = options.reducedMotion;
  let ambNow: Ambiance = options.ambiance;
  let ambT: { from: Ambiance; to: Ambiance; t0: number } | null = null;
  const setAmbiance = (name: Ambiance, animate: boolean) => {
    lighting.envFor(name);
    if (ambT !== null) {
      lighting.mix(targets, ambT.to, ambT.to, 1);
      ambNow = ambT.to;
      ambT = null;
    }
    if (!animate || ambNow === name) {
      lighting.mix(targets, name, name, 1);
      ctx.scene.environment = lighting.envFor(name);
      ambNow = name;
    } else {
      ambT = { from: ambNow, to: name, t0: performance.now() };
    }
    shadowDirty = Math.max(shadowDirty, 1);
  };
  setAmbiance(options.ambiance, false);

  const labelScale = Math.min(1, Math.pow(host.clientWidth / 900, 0.55));
  const fit = () => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    ctx.renderer.setSize(w, h, false);
    const pr = ctx.renderer.getPixelRatio();
    post.composer?.setPixelRatio(pr);
    post.composer?.setSize(w, h);
    if (post.bloom && small) post.bloom.resolution.set(w / 2, h / 2);
    water.WU.uRes.value.set(w * pr, h * pr);
    const rs = small ? 0.38 : 0.5;
    post.reflRT.setSize(Math.max(2, Math.round(w * pr * rs)), Math.max(2, Math.round(h * pr * rs)));
    view.fit(w, h);
  };
  fit();
  const resize = new ResizeObserver(fit);
  resize.observe(host);

  const player = createPlayer(packets, waves, buildings, routeModules(data.routes));
  let selected: string | null = null;
  const interaction = bindPointer(canvas, view.camera, pickables, options, view.hold);

  let dead = false;
  let raf = 0;
  let last = performance.now();
  const t0 = last;
  let frames = 0;
  let slowAcc = 0;
  let checked = false;
  let declutterTick = 0;
  const frame = (now: number) => {
    if (dead) return;
    raf = requestAnimationFrame(frame);
    if (document.hidden) {
      last = now;
      return;
    }
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const el = now - t0;
    // Qualité adaptative : si l'appareil peine, les reflets, puis le halo, puis la définition.
    if (!checked && el > 2500) {
      frames++;
      slowAcc += dt;
      if (frames >= 90) {
        checked = true;
        const avg = slowAcc / frames;
        if (avg > 0.026) reflections = false;
        if (avg > 0.04) post.dropComposer();
        if (avg > 0.055) {
          ctx.renderer.setPixelRatio(1);
          fit();
        }
        if (!reflections) water.WU.uReflK.value = 0;
      }
    }
    // Les tours poussent à l'arrivée.
    let growing = false;
    for (const b of buildings.values()) {
      const k = reduce ? 1 : Math.min(1, Math.max(0, (el - b.delay) / 800));
      if (k < 1) growing = true;
      b.grp.scale.y = Math.max(0.001, 1 - Math.pow(1 - k, 3));
    }
    if (growing) shadowDirty = 2;
    if (ambT !== null) {
      const k = Math.min(1, (now - ambT.t0) / 1600);
      const e = k * k * (3 - 2 * k);
      lighting.mix(targets, ambT.from, ambT.to, e);
      ctx.scene.environment = lighting.envFor(e < 0.5 ? ambT.from : ambT.to);
      if (k >= 1) {
        ambNow = ambT.to;
        ambT = null;
      }
    }
    if (!reduce) {
      ctx.U.uTime.value = now / 1000;
      ctx.U.uCloudP.value.x = ((now / 1000) * 0.0045) % 1;
      ctx.U.uCloudP.value.y = ((now / 1000) * 0.0021) % 1;
      for (const bc of beacons) {
        if (bc.kind === 'blink')
          bc.sp.material.opacity = 0.35 + 0.65 * (Math.sin(now / 420 + bc.ph) > 0.2 ? 1 : 0.15);
        else bc.grp.rotation.y = now / 2600;
      }
      water.waterNormal.offset.set((now / 90000) % 1, (now / 140000) % 1);
      selection.update(now, dt);
    }
    player.update(now, dt, reduce, selected);
    const zoomed = view.update(now, !reduce, selected === null);
    if (zoomed) {
      const z = view.camera.zoom;
      labels.rescale((view.wpp() / z) * Math.pow(z, 0.25) * labelScale);
      lamps.glowPts.material.size =
        (small ? 6.5 : 8) * Math.pow(z, 0.8) * Math.min(1.2, Math.max(0.6, 1.4 / view.wpp()));
    }
    if (++declutterTick % 6 === 0)
      labels.declutter(view.camera, host.clientWidth, host.clientHeight, labelScale);
    const composer = post.composer;
    if (reflections && composer !== null) post.renderReflection();
    if (shadowDirty > 0) {
      ctx.renderer.shadowMap.needsUpdate = true;
      shadowDirty--;
    }
    if (composer !== null) composer.render();
    else ctx.renderer.render(ctx.scene, view.camera);
  };
  raf = requestAnimationFrame(frame);

  return {
    setAmbiance: (name) => setAmbiance(name, !reduce),
    setReducedMotion: (value) => {
      reduce = value;
      if (reduce) player.clear();
    },
    play: (event, delayMs) => player.play(event, delayMs),
    select: (id) => {
      selected = id;
      const focus = selection.apply(id);
      shadowDirty = Math.max(shadowDirty, 1);
      view.focus(focus?.target ?? null, reduce);
    },
    zoom: (factor) => view.zoom(factor, reduce),
    dispose: () => {
      dead = true;
      cancelAnimationFrame(raf);
      resize.disconnect();
      interaction();
      packets.dispose();
      selection.dispose();
      view.dispose();
      post.dispose();
      disposeScene(ctx.scene);
      ctx.renderer.dispose();
      ctx.renderer.forceContextLoss();
    },
  };
}
