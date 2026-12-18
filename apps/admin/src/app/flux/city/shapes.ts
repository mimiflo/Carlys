import * as THREE from 'three';
import { mergeBufferGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Un rectangle aux coins arrondis, centré, dans le plan (x, z). */
export function rounded(w: number, d: number, radius: number): THREE.Shape {
  const s = new THREE.Shape();
  const x0 = -w / 2;
  const z0 = -d / 2;
  const r = Math.min(radius, w / 2 - 1, d / 2 - 1);
  s.moveTo(x0 + r, z0);
  s.lineTo(x0 + w - r, z0);
  s.quadraticCurveTo(x0 + w, z0, x0 + w, z0 + r);
  s.lineTo(x0 + w, z0 + d - r);
  s.quadraticCurveTo(x0 + w, z0 + d, x0 + w - r, z0 + d);
  s.lineTo(x0 + r, z0 + d);
  s.quadraticCurveTo(x0, z0 + d, x0, z0 + d - r);
  s.lineTo(x0, z0 + r);
  s.quadraticCurveTo(x0, z0, x0 + r, z0);
  return s;
}

export function circle(r: number): THREE.Shape {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  return s;
}

/**
 * Une dalle extrudée de [bottom] à [top]. Le dessous s'arrête juste sous
 * l'eau : rien à refléter plus bas.
 */
export function slab(
  shape: THREE.Shape,
  top: number,
  bottom: number,
  capMat: THREE.Material,
  sideMat: THREE.Material,
  bevel = 0,
): THREE.Mesh {
  const depth = Math.max(0.5, top - bottom - 2 * bevel);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 18,
  });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, top - bevel, 0);
  const m = new THREE.Mesh(geo, [capMat, sideMat]);
  m.receiveShadow = true;
  m.castShadow = true;
  return m;
}

/**
 * Un groupe d'objets fixes fondu en un objet par matériau : beaucoup moins
 * d'appels de dessin (1 415 → 288 mesurés sur la ville entière).
 */
export function mergeGroup(group: THREE.Group): THREE.Group {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const rel = new THREE.Matrix4();
  const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh || Array.isArray(o.material))
      return;
    const source = o.geometry as THREE.BufferGeometry;
    const geo = source.index ? source.toNonIndexed() : source.clone();
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
    }
    if (!geo.getAttribute('uv')) {
      const count = geo.getAttribute('position').count;
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    geo.clearGroups();
    geo.morphAttributes = {};
    geo.applyMatrix4(rel.multiplyMatrices(inv, o.matrixWorld));
    const mat = o.material as THREE.Material;
    const bucket = buckets.get(mat.uuid) ?? { mat, geos: [] };
    bucket.geos.push(geo);
    buckets.set(mat.uuid, bucket);
  });
  const out = new THREE.Group();
  out.position.copy(group.position);
  out.rotation.copy(group.rotation);
  out.scale.copy(group.scale);
  for (const { mat, geos } of buckets.values()) {
    const merged = geos.length > 1 ? mergeBufferGeometries(geos, false) : geos[0];
    if (merged) out.add(new THREE.Mesh(merged, mat));
    else for (const g of geos) out.add(new THREE.Mesh(g, mat));
  }
  return out;
}
