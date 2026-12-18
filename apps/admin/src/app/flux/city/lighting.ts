import * as THREE from 'three';
import { type UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { AMB, type Ambiance, AMBIANCES, type Preset } from './ambiances';
import { type Ctx } from './base';
import { type Water } from './water';

type NumKey = { [K in keyof Preset]: Preset[K] extends number ? K : never }[keyof Preset];

interface Prepared {
  A: Preset;
  sun: THREE.Color;
  hs: THREE.Color;
  hg: THREE.Color;
  fill: THREE.Color;
  deep: THREE.Color;
  shal: THREE.Color;
  foam: THREE.Color;
  fog: THREE.Color;
  dir: THREE.Vector3;
}

const SKY_FRAGMENT = [
  'uniform vec3 top, mid, hor, low, sunC, sun; varying vec3 vP;',
  'void main(){',
  '  float h = vP.y;',
  '  vec3 c = mix(mid, top, smoothstep(0.05, 0.6, h));',
  '  c = mix(hor, c, smoothstep(-0.02, 0.22, h));',
  '  c = mix(low, c, smoothstep(-0.25, -0.02, h));',
  '  float s = max(dot(vP, normalize(sun)), 0.0);',
  '  c += sunC * (pow(s, 48.0) * 2.0 + pow(s, 5.0) * 0.22);',
  '  gl_FragColor = vec4(c, 1.0);',
  '}',
].join('\n');

/** Ce que l'ambiance règle, hors des lumières elles-mêmes. */
export interface AmbianceTargets {
  water: Water;
  bulbMat: THREE.MeshBasicMaterial;
  bulbBase: THREE.Color;
  glowPts: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  beamMats: THREE.MeshBasicMaterial[];
  glassMats: THREE.MeshStandardMaterial[];
  lights: { l: THREE.PointLight; i: number }[];
  postWall: THREE.MeshStandardMaterial;
  bloom: () => UnrealBloomPass | null;
  /** Les reflets restent-ils allumés (la qualité adaptative peut les couper) ? */
  reflections: () => boolean;
  hdr: boolean;
}

/**
 * Ciel (pour les reflets de l'environnement), soleil, ciel bleu et contre-jour,
 * et le mélange de deux ambiances, que la transition anime.
 */
export function createLighting(ctx: Ctx) {
  const { renderer, scene, small } = ctx;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const skyU = {
    top: { value: new THREE.Color() },
    mid: { value: new THREE.Color() },
    hor: { value: new THREE.Color() },
    low: { value: new THREE.Color() },
    sunC: { value: new THREE.Color() },
    sun: { value: new THREE.Vector3(0, 1, 0) },
  };
  const sky = new THREE.Scene();
  sky.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(100, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: skyU,
        vertexShader:
          'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: SKY_FRAGMENT,
      }),
    ),
  );
  const envs = new Map<Ambiance, THREE.Texture>();
  const envFor = (k: Ambiance): THREE.Texture => {
    const found = envs.get(k);
    if (found !== undefined) return found;
    const A = AMB[k];
    skyU.top.value.set(A.sky[0]);
    skyU.mid.value.set(A.sky[1]);
    skyU.hor.value.set(A.sky[2]);
    skyU.low.value.set(A.sky[3]);
    skyU.sunC.value.set(A.sunSky).multiplyScalar(A.sunK);
    skyU.sun.value.set(...A.sunDir);
    const env = pmrem.fromScene(sky, 0.02).texture;
    envs.set(k, env);
    return env;
  };

  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 0.7);
  const sun = new THREE.DirectionalLight(0xffffff, 2.0);
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
  Object.assign(sun.shadow.camera, {
    left: -760,
    right: 760,
    top: 760,
    bottom: -760,
    near: 50,
    far: 2200,
  });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.8;
  sun.shadow.radius = 3;
  const fill = new THREE.DirectionalLight(0xffffff, 0.4);
  fill.position.set(520, 300, -420);
  scene.add(hemi, sun, sun.target, fill);

  const AM = Object.fromEntries(
    AMBIANCES.map((k) => {
      const A = AMB[k];
      return [
        k,
        {
          A,
          sun: new THREE.Color(A.sun),
          hs: new THREE.Color(A.hemiSky),
          hg: new THREE.Color(A.hemiGround),
          fill: new THREE.Color(A.fill),
          deep: new THREE.Color(A.deep),
          shal: new THREE.Color(A.shallow),
          foam: new THREE.Color(A.foam),
          fog: new THREE.Color(A.fog),
          dir: new THREE.Vector3(...A.sunDir).normalize(),
        },
      ];
    }),
  ) as Record<Ambiance, Prepared>;
  const tv = new THREE.Vector3();

  /** Règle toute la ville entre deux ambiances ([k] = 0 : [a], 1 : [b]). */
  const mix = (t: AmbianceTargets, a: Ambiance, b: Ambiance, k: number) => {
    const A = AM[a];
    const B = AM[b];
    const m = (f: NumKey) => A.A[f] + (B.A[f] - A.A[f]) * k;
    const mb = (i: 0 | 1 | 2) => A.A.bloom[i] + (B.A.bloom[i] - A.A.bloom[i]) * k;
    sun.color.copy(A.sun).lerp(B.sun, k);
    sun.intensity = m('sunI');
    tv.copy(A.dir).lerp(B.dir, k).normalize();
    sun.position.copy(tv).multiplyScalar(900);
    hemi.color.copy(A.hs).lerp(B.hs, k);
    hemi.groundColor.copy(A.hg).lerp(B.hg, k);
    hemi.intensity = m('hemiI');
    fill.color.copy(A.fill).lerp(B.fill, k);
    fill.intensity = m('fillI');
    renderer.toneMappingExposure = m('exposure');
    const bloom = t.bloom();
    if (bloom) {
      bloom.strength = mb(0) * (small ? 0.85 : 1);
      bloom.radius = mb(1);
      bloom.threshold = mb(2) * (t.hdr ? 1 : 0.8);
    }
    const WU = t.water.WU;
    WU.uDeep.value.copy(A.deep).lerp(B.deep, k);
    WU.uShallow.value.copy(A.shal).lerp(B.shal, k);
    WU.uFoam.value.copy(A.foam).lerp(B.foam, k);
    WU.uReflK.value = t.reflections() ? m('refl') : 0;
    t.water.waterMat.roughness = m('rough');
    const fog = scene.fog as THREE.Fog;
    fog.color.copy(A.fog).lerp(B.fog, k);
    fog.near = m('fogN');
    fog.far = m('fogF');
    const { U } = ctx;
    U.uWin.value = m('win');
    U.uLit.value = m('lit');
    U.uCrownK.value = m('crown');
    U.uLampK.value = m('lamp');
    U.uCloudP.value.z = ctx.clouds ? m('cloud') : 0;
    const gk = m('glow');
    for (const { mat, base } of ctx.glows) mat.color.copy(base).multiplyScalar(gk);
    t.bulbMat.color.copy(t.bulbBase).multiplyScalar(m('bulb'));
    t.glowPts.material.opacity = m('pts');
    t.glowPts.visible = t.glowPts.material.opacity > 0.02;
    for (const bm of t.beamMats) bm.opacity = m('beam');
    const glass = m('glass');
    for (const gm of t.glassMats) gm.envMapIntensity = 0.9 * glass;
    for (const { l, i } of t.lights) l.intensity = i * m('plights');
    t.postWall.emissiveIntensity = 0.9 * Math.min(1, m('win'));
  };

  return { envFor, mix, sun, hemi, fill };
}

export type Lighting = ReturnType<typeof createLighting>;
