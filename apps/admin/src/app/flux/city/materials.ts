import * as THREE from 'three';
import { type Ctx, frg, vtx } from './base';
import { type Style } from './places';

/** Uniformes propres à une façade : graine des fenêtres et couleur de la couronne. */
export interface FacadeUniforms {
  [uniform: string]: THREE.IUniform;
  uSeed: THREE.IUniform<number>;
  uCrown: THREE.IUniform<THREE.Color>;
}

const FAC: Record<
  Style,
  {
    map: 'facade_verre' | 'facade_brique' | 'facade_beton' | 'facade_pierre';
    metalness: number;
    roughness: number;
    env: number;
    rug: boolean;
  }
> = {
  verre: { map: 'facade_verre', metalness: 0.2, roughness: 0.16, env: 0.9, rug: false },
  brique: { map: 'facade_brique', metalness: 0, roughness: 1, env: 0.6, rug: true },
  beton: { map: 'facade_beton', metalness: 0, roughness: 1, env: 0.6, rug: true },
  pierre: { map: 'facade_pierre', metalness: 0.1, roughness: 0.6, env: 0.6, rug: false },
};

const FACADE_EMISSIVE = [
  '\tvec2 wc = floor(vUv * 4.0 + 0.002);',
  '\tfloat hw = h12(wc + uSeed);',
  '\tfloat on = step(hw, uLit);',
  '\tfloat slot = floor(uTime * 0.08 + hw * 53.0);',
  '\tif (h12(wc * 1.7 + slot) < 0.035) on = 1.0 - on;',
  '\ttotalEmissiveRadiance *= on * (0.45 + 0.95 * h12(wc * 1.31 + uSeed * 0.71)) * uWin;',
  '\ttotalEmissiveRadiance += vec3(1.0, 0.74, 0.46) * emissive * (1.0 - smoothstep(3.5, 6.0, vH)) * 0.5 * uWin;',
  '\tif (vCrown > 0.5) { diffuseColor.rgb *= 0.15; totalEmissiveRadiance = uCrown * uCrownK; }',
].join('\n');

/** Les matériaux de la ville, construits une fois sur le socle. */
export function createMaterials(ctx: Ctx) {
  const { texOf, patch, U } = ctx;
  const M = {
    rock: new THREE.MeshStandardMaterial({
      map: texOf('roche', { rx: 1 / 70, ry: 1 / 70 }),
      normalMap: texOf('roche_normal', { srgb: false, rx: 1 / 70, ry: 1 / 70 }),
      roughness: 0.92,
    }),
    curb: new THREE.MeshStandardMaterial({ color: 0x8f8b93, roughness: 0.8 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0x55525d, roughness: 0.85 }),
    metalDark: new THREE.MeshStandardMaterial({ color: 0x2c2a35, roughness: 0.45, metalness: 0.6 }),
  };

  // Pelouse : la même texture à grande échelle casse la répétition.
  const grassMat = (shade?: THREE.ColorRepresentation) =>
    patch(
      new THREE.MeshStandardMaterial({
        map: texOf('herbe', { rx: 1 / 90, ry: 1 / 90 }),
        roughness: 0.95,
        color: new THREE.Color(shade ?? 0xffffff).multiplyScalar(1.12),
      }),
      'grass',
      (sh) => {
        frg(
          sh,
          '',
          ['map_fragment'],
          ['\tdiffuseColor.rgb *= 0.62 + 1.1 * texture2D(map, vUv * 0.083 + 0.31).g;'],
        );
      },
    );

  // Façades : chaque fenêtre s'allume selon l'ambiance, quelques-unes changent de temps en temps.
  const glassMats: THREE.MeshStandardMaterial[] = [];
  const facadeMat = (style: Style, seed: number, crown: string) => {
    const F = FAC[style];
    const mat = new THREE.MeshStandardMaterial({
      map: texOf(F.map),
      emissiveMap: texOf(`${F.map}_lum`),
      emissive: 0xffffff,
      emissiveIntensity: 1.6,
      metalness: F.metalness,
      roughness: F.roughness,
      envMapIntensity: F.env,
    });
    if (F.rug && F.map !== 'facade_verre' && F.map !== 'facade_pierre') {
      mat.roughnessMap = texOf(`${F.map}_rug`, { srgb: false });
    }
    if (style === 'verre') glassMats.push(mat);
    const own: FacadeUniforms = {
      uSeed: { value: seed },
      uCrown: { value: new THREE.Color(crown) },
    };
    patch(mat, 'facade', (sh) => {
      Object.assign(sh.uniforms, own, {
        uTime: U.uTime,
        uWin: U.uWin,
        uLit: U.uLit,
        uCrownK: U.uCrownK,
      });
      vtx(
        sh,
        'attribute float crown; varying float vCrown; varying float vH;',
        'vCrown = crown; vH = position.y;',
      );
      frg(
        sh,
        'uniform float uSeed, uTime, uWin, uLit, uCrownK; uniform vec3 uCrown; varying float vCrown; varying float vH;',
        ['color_fragment', 'emissivemap_fragment'],
        ['\tdiffuseColor.rgb *= mix(0.45, 1.0, smoothstep(0.0, 10.0, vH));', FACADE_EMISSIVE],
      );
    });
    return { mat, own };
  };

  // Toits : un atlas (gravier, panneaux solaires, toit végétal, héliport) et leurs lumières de nuit.
  const roofT = {
    map: texOf('toit_atlas'),
    lum: texOf('toit_atlas_lum'),
    rug: texOf('toit_atlas_rug', { srgb: false }),
  };
  for (const t of Object.values(roofT)) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  const roofMat = () =>
    patch(
      new THREE.MeshStandardMaterial({
        map: roofT.map,
        emissiveMap: roofT.lum,
        emissive: 0xffffff,
        emissiveIntensity: 1,
        roughnessMap: roofT.rug,
        roughness: 1,
        metalness: 0.05,
        envMapIntensity: 0.8,
      }),
      'roof',
      (sh) => {
        sh.uniforms.uLampK = U.uLampK;
        frg(
          sh,
          'uniform float uLampK;',
          ['emissivemap_fragment'],
          ['\ttotalEmissiveRadiance *= uLampK * 1.3;'],
        );
      },
    );

  // Dalle des quartiers : pavés + plan dessiné (rues, parcs, ombres) + flaques de lumière.
  const plazaMat = (tint: string, plan: THREE.Texture, lum: THREE.Texture, xf: THREE.Vector4) =>
    patch(
      new THREE.MeshStandardMaterial({
        map: texOf('paves', { rx: 1 / 46, ry: 1 / 46 }),
        normalMap: texOf('paves_normal', { srgb: false, rx: 1 / 46, ry: 1 / 46 }),
        normalScale: new THREE.Vector2(0.8, 0.8),
        roughness: 0.82,
        color: new THREE.Color(tint).lerp(new THREE.Color(0xffffff), 0.86).multiplyScalar(0.92),
        emissive: 0xffffff,
        emissiveIntensity: 1,
      }),
      'plaza',
      (sh) => {
        Object.assign(sh.uniforms, {
          uPlan: { value: plan },
          uPlanLum: { value: lum },
          uPlanXf: { value: xf },
          uLampK: U.uLampK,
        });
        vtx(
          sh,
          'uniform vec4 uPlanXf; varying vec2 vPlan;',
          'vPlan = uv * uPlanXf.xy + uPlanXf.zw;',
        );
        frg(
          sh,
          'uniform sampler2D uPlan, uPlanLum; uniform float uLampK; varying vec2 vPlan;',
          ['map_fragment', 'emissivemap_fragment'],
          [
            '\tvec4 pl = texture2D(uPlan, vPlan); diffuseColor.rgb = mix(diffuseColor.rgb, pl.rgb, pl.a);',
            '\ttotalEmissiveRadiance = texture2D(uPlanLum, vPlan).rgb * uLampK * emissive;',
          ],
        );
      },
    );

  // Tablier des ponts : flaques de lumière sous les lampadaires (attribut par sommet).
  const deckMat = (opts: THREE.MeshStandardMaterialParameters) =>
    patch(new THREE.MeshStandardMaterial(opts), 'deck', (sh) => {
      Object.assign(sh.uniforms, { uLampK: U.uLampK, uLampCol: U.uLampCol });
      vtx(sh, 'attribute float lamp; varying float vLamp;', 'vLamp = lamp;');
      frg(
        sh,
        'uniform float uLampK; uniform vec3 uLampCol; varying float vLamp;',
        ['emissivemap_fragment'],
        ['\ttotalEmissiveRadiance += uLampCol * vLamp * uLampK * 0.6;'],
      );
    });

  return { M, grassMat, facadeMat, roofMat, plazaMat, deckMat, glassMats };
}

export type Materials = ReturnType<typeof createMaterials>;
