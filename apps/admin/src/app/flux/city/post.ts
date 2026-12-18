import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { type Ctx } from './base';
import { Y } from './places';
import { type Water } from './water';

/**
 * Post-traitement : halo lumineux (bloom) puis ACES et sRGB dans une dernière
 * passe, et reflets de la ville retournée sous l'eau, rendus à demi-définition.
 * Sans WebGL 2 ni rendu flottant, le halo se contente de 8 bits.
 */
export function createPost(ctx: Ctx, camera: THREE.Camera, water: Water) {
  const { renderer, scene, world, overlay, small } = ctx;
  const gl2 = renderer.capabilities.isWebGL2;
  const hdr =
    gl2 &&
    (renderer.extensions.has('EXT_color_buffer_float') ||
      renderer.extensions.has('EXT_color_buffer_half_float'));
  let composer: EffectComposer | null = null;
  let bloom: UnrealBloomPass | null = null;
  try {
    const rt = new THREE.WebGLRenderTarget(2, 2, {
      type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: gl2 && !small ? 4 : 0,
    });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.7, 0.55, 0.9);
    // Le halo s'ajoute sans écraser l'alpha : le fond de la page reste visible.
    const bm = bloom.materialCopy;
    bm.blending = THREE.CustomBlending;
    bm.blendEquation = THREE.AddEquation;
    bm.blendSrc = THREE.SrcAlphaFactor;
    bm.blendDst = THREE.OneFactor;
    bm.blendSrcAlpha = THREE.ZeroFactor;
    bm.blendDstAlpha = THREE.OneFactor;
    composer.addPass(bloom);
    composer.addPass(
      new ShaderPass({
        uniforms: { tDiffuse: { value: null } },
        vertexShader:
          'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader:
          'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tDiffuse, vUv);\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n}',
      }),
    );
  } catch (error) {
    // Sans cible de rendu utilisable, la ville se dessine directement, sans halo ni reflets.
    console.warn('Flux en direct : post-traitement indisponible', error);
    composer = null;
    bloom = null;
  }
  const reflRT = new THREE.WebGLRenderTarget(2, 2, {
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
  });
  water.WU.uRefl.value = reflRT.texture;

  const renderReflection = () => {
    water.water.visible = false;
    overlay.visible = false;
    world.scale.y = -1;
    world.position.y = 2 * Y.water;
    renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(reflRT);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    world.scale.y = 1;
    world.position.y = 0;
    water.water.visible = true;
    overlay.visible = true;
  };

  return {
    hdr,
    get composer() {
      return composer;
    },
    get bloom() {
      return bloom;
    },
    /** Qualité adaptative : l'appareil peine, on renonce au halo (et donc aux reflets). */
    dropComposer() {
      composer?.dispose();
      composer = null;
    },
    reflRT,
    renderReflection,
    dispose() {
      composer?.dispose();
      reflRT.dispose();
    },
  };
}

export type Post = ReturnType<typeof createPost>;
