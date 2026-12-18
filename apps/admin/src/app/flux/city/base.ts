import * as THREE from 'three';
import { newCanvas, sharedCanvases } from './canvas';
import { seeded } from './seeded';
import { type Places } from './places';
import { type TextureName } from './textures';

export type Shader = THREE.Shader;
type GlowMaterial = THREE.MeshBasicMaterial | THREE.LineBasicMaterial;

/** Un matériau lumineux et sa couleur de référence, que l'ambiance module. */
export interface Glow {
  mat: GlowMaterial;
  base: THREE.Color;
}

/** Réglages partagés par les shaders patchés, animés par la boucle et l'ambiance. */
export interface SharedUniforms {
  [uniform: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uWin: THREE.IUniform<number>;
  uLit: THREE.IUniform<number>;
  uCrownK: THREE.IUniform<number>;
  uLampK: THREE.IUniform<number>;
  uLampCol: THREE.IUniform<THREE.Color>;
  uClouds: THREE.IUniform<THREE.Texture>;
  uCloudP: THREE.IUniform<THREE.Vector3>;
}

export interface TextureOptions {
  srgb?: boolean;
  rx?: number;
  ry?: number;
}

/**
 * Le socle commun à tous les morceaux de la ville : rendu, scène, textures,
 * retouches de shaders et listes que la boucle et l'ambiance animent.
 */
export interface Ctx {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  /** Tout ce qui se reflète dans l'eau. */
  world: THREE.Group;
  /** Étiquettes, arcs, sélection : jamais reflétés. */
  overlay: THREE.Group;
  add<O extends THREE.Object3D>(object: O): O;
  PL: Places;
  portrait: boolean;
  /** Téléphone ou petit écran : moins de définition, pas de projecteurs. */
  small: boolean;
  maxAniso: number;
  rnd: () => number;
  U: SharedUniforms;
  /** L'ombre des nuages a pu être greffée dans les shaders de cette version de three. */
  clouds: boolean;
  texOf(name: TextureName, options?: TextureOptions): THREE.Texture;
  patch<M extends THREE.Material>(mat: M, kind: string, fn?: (sh: Shader) => void): M;
  patched: Set<THREE.Material>;
  canvasTex(
    w: number,
    h: number,
    draw: (x: CanvasRenderingContext2D, w: number, h: number) => void,
  ): THREE.CanvasTexture;
  planTex(canvas: HTMLCanvasElement): THREE.CanvasTexture;
  glowTex: THREE.CanvasTexture;
  beamTex: THREE.CanvasTexture;
  noise: HTMLCanvasElement;
  glows: Glow[];
  glowMat(hex: THREE.ColorRepresentation, k?: number): THREE.MeshBasicMaterial;
  glowLine(hex: THREE.ColorRepresentation, k: number): THREE.LineBasicMaterial;
  std<M extends THREE.Material>(key: string, make: () => M): M;
}

/** Ajoute [decl] en tête du vertex shader et [body] après `begin_vertex`. */
export function vtx(sh: Shader, decl: string, body: string): void {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', `#include <common>\n${decl}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${body}`);
}

/** Ajoute [decl] en tête du fragment shader et chaque [body] après son morceau [at]. */
export function frg(
  sh: Shader,
  decl: string,
  at: readonly string[],
  body: readonly string[],
): void {
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${decl}`);
  at.forEach((chunk, i) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      `#include <${chunk}>`,
      `#include <${chunk}>\n${body[i] ?? ''}`,
    );
  });
}

// L'ombre des nuages passe dans l'axe du soleil, à travers la carte d'ombre.
const LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(
  'vDirectionalShadowCoord[ i ] ) : 1.0;',
  'vDirectionalShadowCoord[ i ] ) : 1.0;\n\t\tdirectLight.color *= cloudK( vDirectionalShadowCoord[ i ] );',
);
const HEAD = [
  'uniform sampler2D uClouds; uniform vec3 uCloudP;',
  'float cloudK(vec4 sc){ return 1.0 - uCloudP.z * texture2D(uClouds, sc.xy * 1.6 + uCloudP.xy).r; }',
  'float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }',
].join('\n');
// Le reflet spéculaire d'un soleil rasant sur une surface lisse éblouissait : plafonné partout.
const SPECULAR_CAP =
  '#include <lights_fragment_end>\n\treflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(0.8));';

export function createBase(
  canvas: HTMLCanvasElement,
  PL: Places,
  options: {
    portrait: boolean;
    small: boolean;
    textureUrl: (name: TextureName) => string;
    manager: THREE.LoadingManager;
  },
): Ctx {
  THREE.ColorManagement.legacyMode = false; // couleurs hexadécimales lues en sRGB
  const { small, portrait } = options;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(small ? 1.5 : 2, window.devicePixelRatio || 1));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0x000000, 0);
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x000000, 1800, 5000);
  const world = new THREE.Group();
  const overlay = new THREE.Group();
  scene.add(world, overlay);

  const loader = new THREE.TextureLoader(options.manager);
  const cache = new Map<
    TextureName,
    { base: THREE.Texture; ok: boolean; waiting: THREE.Texture[] }
  >();
  const texOf = (name: TextureName, { srgb = true, rx = 1, ry = 1 }: TextureOptions = {}) => {
    let entry = cache.get(name);
    if (entry === undefined) {
      const created = { base: new THREE.Texture(), ok: false, waiting: [] as THREE.Texture[] };
      created.base = loader.load(options.textureUrl(name), () => {
        created.ok = true;
        for (const t of created.waiting) t.needsUpdate = true;
      });
      cache.set(name, created);
      entry = created;
    }
    // Même image, réglages propres : `clone()` réclamerait un envoi avant chargement.
    const t = new THREE.Texture();
    t.source = entry.base.source;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = maxAniso;
    t.encoding = srgb ? THREE.sRGBEncoding : THREE.LinearEncoding;
    if (entry.ok) t.needsUpdate = true;
    else entry.waiting.push(t);
    return t;
  };

  const U: SharedUniforms = {
    uTime: { value: 0 },
    uWin: { value: 1 },
    uLit: { value: 0.6 },
    uCrownK: { value: 1 },
    uLampK: { value: 1 },
    uLampCol: { value: new THREE.Color('#ffc58c') },
    uClouds: { value: texOf('nuages', { srgb: false }) },
    uCloudP: { value: new THREE.Vector3(0, 0, 0) },
  };
  const clouds = LIGHTS !== THREE.ShaderChunk.lights_fragment_begin;
  const patched = new Set<THREE.Material>();
  const patch = <M extends THREE.Material>(mat: M, kind: string, fn?: (sh: Shader) => void): M => {
    patched.add(mat);
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uClouds = U.uClouds;
      sh.uniforms.uCloudP = U.uCloudP;
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <common>',
        `#include <common>\n${HEAD}`,
      );
      if (clouds) {
        sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_begin>', LIGHTS);
      }
      fn?.(sh);
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', SPECULAR_CAP);
    };
    mat.customProgramCacheKey = () => `carlys-${kind}`;
    return mat;
  };

  const canvasTex: Ctx['canvasTex'] = (w, h, draw) => {
    const [c, x] = newCanvas(w, h);
    draw(x, w, h);
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    return t;
  };
  const planTex = (c: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = maxAniso;
    return t;
  };
  const { glowTex, beamTex, noise } = sharedCanvases(canvasTex);

  const glows: Glow[] = [];
  const glowCache = new Map<string, THREE.MeshBasicMaterial>();
  const glowMat = (hex: THREE.ColorRepresentation, k = 2.2) => {
    const key = `${new THREE.Color(hex).getHexString()}|${k}`;
    let m = glowCache.get(key);
    if (m === undefined) {
      m = new THREE.MeshBasicMaterial({
        color: new THREE.Color(hex).multiplyScalar(k),
        toneMapped: false,
        fog: false,
      });
      glows.push({ mat: m, base: m.color.clone() });
      glowCache.set(key, m);
    }
    return m;
  };
  const glowLine = (hex: THREE.ColorRepresentation, k: number) => {
    const m = new THREE.LineBasicMaterial({
      color: new THREE.Color(hex).multiplyScalar(k),
      toneMapped: false,
      transparent: true,
      opacity: 0.9,
      fog: false,
    });
    glows.push({ mat: m, base: m.color.clone() });
    return m;
  };
  const stdCache = new Map<string, THREE.Material>();
  const std = <M extends THREE.Material>(key: string, make: () => M): M => {
    const found = stdCache.get(key);
    if (found !== undefined) return found as M;
    const made = make();
    stdCache.set(key, made);
    return made;
  };

  return {
    renderer,
    scene,
    world,
    overlay,
    add: (object) => {
      world.add(object);
      return object;
    },
    PL,
    portrait,
    small,
    maxAniso,
    rnd: seeded(),
    U,
    clouds,
    texOf,
    patch,
    patched,
    canvasTex,
    planTex,
    glowTex,
    beamTex,
    noise,
    glows,
    glowMat,
    glowLine,
    std,
  };
}
