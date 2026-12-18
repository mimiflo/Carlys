import * as THREE from 'three';
import { type Ctx } from './base';
import { ILOTS, ISL, type Place, QUARTIERS, Y } from './places';

export interface WaterUniforms {
  [uniform: string]: THREE.IUniform;
  fadeR: THREE.IUniform<number>;
  uShore: THREE.IUniform<THREE.DataTexture>;
  uShoreS: THREE.IUniform<number>;
  uDeep: THREE.IUniform<THREE.Color>;
  uShallow: THREE.IUniform<THREE.Color>;
  uFoam: THREE.IUniform<THREE.Color>;
  uRefl: THREE.IUniform<THREE.Texture | null>;
  uRes: THREE.IUniform<THREE.Vector2>;
  uReflK: THREE.IUniform<number>;
}

/** Le rayon de la mer : la ville entière, et une marge. */
export function seaRadius(places: readonly Place[]): number {
  return (
    Math.max(
      ...places.map(
        (P) => Math.hypot(P.x, P.z) + (P.w !== undefined ? Math.max(P.w, P.d ?? 0) / 2 : 60),
      ),
    ) + 120
  );
}

/** Distance au rivage le plus proche, calculée une fois (0 = rivage, 1 = large). */
function shoreTexture(ctx: Ctx, R0: number): THREE.DataTexture {
  const SH = 384;
  const data = new Uint8Array(SH * SH * 4);
  const isl: [number, number, number, number, number][] = [];
  for (const k of QUARTIERS) {
    const P = ctx.PL[k];
    isl.push([P.x, P.z, (P.w ?? 0) / 2 + ISL, (P.d ?? 0) / 2 + ISL, 40]);
  }
  for (const k of ILOTS) {
    const P = ctx.PL[k];
    const r = P.r ?? 44;
    isl.push([P.x, P.z, r, r, r]);
  }
  for (let j = 0; j < SH; j++) {
    for (let i = 0; i < SH; i++) {
      const wx = ((i + 0.5) / SH) * 2 * R0 - R0;
      const wz = ((j + 0.5) / SH) * 2 * R0 - R0;
      let d = 1e9;
      for (const [cx, cz, hx, hz, r] of isl) {
        const qx = Math.abs(wx - cx) - (hx - r);
        const qz = Math.abs(wz - cz) - (hz - r);
        const e = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
        if (e < d) d = e;
      }
      const v = Math.max(0, Math.min(255, Math.round((d / 150) * 255)));
      const o = (j * SH + i) * 4;
      data[o] = data[o + 1] = data[o + 2] = v;
      data[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, SH, SH, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const LUM = 'vec3(0.2126, 0.7152, 0.0722)';
// Le soleil sur une eau lisse vue de haut faisait briller toute la mer : reflets plafonnés.
const SPECULAR = [
  '#include <lights_fragment_end>',
  `\tvec3 dsp = reflectedLight.directSpecular * 0.05; dsp *= min(1.0, 0.05 / max(dot(dsp, ${LUM}), 1e-4)); reflectedLight.directSpecular = dsp;`,
  `\tvec3 isp = reflectedLight.indirectSpecular; isp *= min(1.0, 0.055 / max(dot(isp, ${LUM}), 1e-4)); reflectedLight.indirectSpecular = isp;`,
].join('\n');
const OUTPUT = [
  '\tvec2 suv = gl_FragCoord.xy / uRes + wDist * 0.012;',
  '\tvec4 rf = texture2D(uRefl, suv) * 0.34 + texture2D(uRefl, suv + vec2(0.0, 0.006)) * 0.22 + texture2D(uRefl, suv - vec2(0.0, 0.006)) * 0.22 + texture2D(uRefl, suv + vec2(0.0, 0.014)) * 0.11 + texture2D(uRefl, suv - vec2(0.0, 0.014)) * 0.11;',
  '\toutgoingLight = mix(outgoingLight, rf.rgb, clamp(rf.a, 0.0, 1.0) * uReflK);',
  '\tfloat band = sin(sd * 150.0 - uTime * 1.3 + texture2D(uShore, vWXZ * uShoreS * 7.0).r * 4.0) * 0.5 + 0.5;',
  '\tfloat foam = (1.0 - smoothstep(0.0, 0.035, sd)) * (0.55 + 0.45 * band) + (1.0 - smoothstep(0.03, 0.09, sd)) * smoothstep(0.82, 0.97, band) * 0.5;',
  '\tfoam *= 0.55 + 0.45 * smoothstep(-0.25, 0.4, wDist.x + wDist.y);',
  '\toutgoingLight = mix(outgoingLight, uFoam * (0.25 + 0.75 * dot(totalDiffuse, vec3(0.3, 0.6, 0.1)) / max(0.0001, dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)))), clamp(foam, 0.0, 1.0) * 0.55);',
  '#include <output_fragment>',
].join('\n');

/**
 * La mer : hauts-fonds turquoise autour des îles, écume qui bat le rivage,
 * vagues (deux couches de normales) et reflets de la ville retournée.
 */
export function buildWater(ctx: Ctx) {
  const R0 = seaRadius(Object.values(ctx.PL));
  const waterNormal = ctx.texOf('eau_normal', { srgb: false, rx: 9, ry: 9 });
  const WU: WaterUniforms = {
    fadeR: { value: R0 },
    uShore: { value: shoreTexture(ctx, R0) },
    uShoreS: { value: 1 / (2 * R0) },
    uDeep: { value: new THREE.Color() },
    uShallow: { value: new THREE.Color() },
    uFoam: { value: new THREE.Color() },
    uRefl: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uReflK: { value: 0 },
  };
  const normals = THREE.ShaderChunk.normal_fragment_maps.replace(
    'vec3 mapN = texture2D( normalMap, vUv ).xyz * 2.0 - 1.0;',
    'vec3 mapN = normalize((texture2D( normalMap, vUv ).xyz * 2.0 - 1.0) + (texture2D( normalMap, vUv * 2.3 + vec2(0.37, uTime * 0.0023) ).xyz * 2.0 - 1.0) * 0.7);\n\twDist = mapN.xy;',
  );
  const waterMat = ctx.patch(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.12,
      metalness: 0.0,
      normalMap: waterNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      transparent: true,
      envMapIntensity: 1.0,
    }),
    'water',
    (sh) => {
      Object.assign(sh.uniforms, WU, { uTime: ctx.U.uTime });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWXZ;')
        .replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvWXZ = (modelMatrix * vec4(transformed, 1.0)).xz;',
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec2 vWXZ; uniform float fadeR, uShoreS, uReflK, uTime; uniform sampler2D uShore, uRefl; uniform vec3 uDeep, uShallow, uFoam; uniform vec2 uRes;',
        )
        .replace(
          '#include <color_fragment>',
          '#include <color_fragment>\n\tfloat sd = texture2D(uShore, vWXZ * uShoreS + 0.5).r;\n\tfloat shal = 1.0 - smoothstep(0.0, 0.34, sd);\n\tdiffuseColor.rgb = mix(uDeep, uShallow, shal * shal);',
        )
        .replace(
          '#include <alphamap_fragment>',
          '#include <alphamap_fragment>\n\tdiffuseColor.a *= 1.0 - smoothstep(fadeR * 0.55, fadeR, length(vWXZ));',
        )
        .replace('#include <lights_fragment_end>', SPECULAR)
        .replace('#include <normal_fragment_maps>', `vec2 wDist = vec2(0.0);\n${normals}`)
        .replace('#include <output_fragment>', OUTPUT);
    },
  );
  const water = new THREE.Mesh(new THREE.CircleGeometry(R0, 96), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.y = Y.water;
  water.receiveShadow = true;
  ctx.scene.add(water);
  return { water, waterMat, WU, waterNormal, R0 };
}

export type Water = ReturnType<typeof buildWater>;
