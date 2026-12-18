import * as THREE from 'three';

type Drawable = THREE.Mesh | THREE.Line | THREE.Points | THREE.Sprite;

/**
 * Libère ce que la scène tient sur la carte graphique — géométries,
 * matériaux et leurs textures — avant de rendre le contexte WebGL : une
 * visite de la page ne doit pas en laisser un derrière elle.
 */
export function disposeScene(scene: THREE.Object3D): void {
  const materials = new Set<THREE.Material>();
  scene.traverse((object) => {
    if (!isDrawable(object)) return;
    object.geometry.dispose();
    const { material } = object;
    for (const m of Array.isArray(material) ? material : [material]) materials.add(m);
  });
  const textures = new Set<THREE.Texture>();
  for (const m of materials) {
    for (const value of Object.values(m)) if (value instanceof THREE.Texture) textures.add(value);
    m.dispose();
  }
  for (const t of textures) t.dispose();
}

function isDrawable(object: THREE.Object3D): object is Drawable {
  return (
    object instanceof THREE.Mesh ||
    object instanceof THREE.Line ||
    object instanceof THREE.Points ||
    object instanceof THREE.Sprite
  );
}
