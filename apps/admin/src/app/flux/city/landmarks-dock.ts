import * as THREE from 'three';
import { type LandmarkKit } from './landmarks';
import { Y } from './places';
import { mergeGroup } from './shapes';

/** Le port des données : silos (PostgreSQL), conteneurs (Redis), entrepôt (S3) et grue. */
export function buildDock(kit: LandmarkKit): void {
  const { ctx, mats } = kit;
  const { PL, glowMat } = ctx;

  const pg = new THREE.Group();
  const silo = kit.tole(0xb8e8cf, 3, 1.6);
  for (const [dx, dz] of [
    [-12, -12],
    [12, -12],
    [0, 10],
  ] as const) {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(11, 11, 48, 28), silo);
    c.position.set(dx, 24, dz);
    pg.add(c);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(11.5, 7, 28), mats.M.concrete);
    cap.position.set(dx, 51.5, dz);
    pg.add(cap);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(11.2, 0.5, 6, 32), glowMat('#3EDC97', 1.5));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(dx, 40, dz);
    pg.add(ring);
  }
  kit.at('postgres', mergeGroup(pg), 3);
  kit.spot('#9CFFDA', PL.postgres.x + 34, Y.plaza + 26, PL.postgres.z + 30, 130, 1.2);

  const rd = new THREE.Group();
  const cols = [0xd8433f, 0xb8312f, 0xe2683a, 0xc23a4a];
  for (let i = 0; i < 6; i++) {
    for (let lvl = 0; lvl < 3 - (i % 3 === 2 ? 1 : 0); lvl++) {
      const b = new THREE.Mesh(
        new THREE.BoxGeometry(24, 9, 10),
        kit.tole(cols[(i + lvl) % cols.length] ?? 0xd8433f, 2, 0.8),
      );
      b.position.set((i % 2) * 26 - 13, 4.5 + lvl * 9.2, Math.floor(i / 2) * 11 - 11);
      rd.add(b);
    }
  }
  if (ctx.portrait) rd.rotation.y = Math.PI / 2;
  kit.at('redis', mergeGroup(rd), 3);

  const s3 = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(64, 22, 38), kit.tole(0x6fb6e6, 4, 1));
  body.position.y = 11;
  s3.add(body);
  const tri = new THREE.Shape();
  tri.moveTo(-20, 0);
  tri.lineTo(20, 0);
  tri.lineTo(0, 12);
  tri.lineTo(-20, 0);
  const roofG = new THREE.ExtrudeGeometry(tri, { depth: 66, bevelEnabled: false });
  roofG.translate(0, 0, -33);
  roofG.rotateY(Math.PI / 2);
  const roof = new THREE.Mesh(roofG, kit.tole(0x3f6e93, 3, 3));
  roof.position.y = 22;
  s3.add(roof);
  const door = new THREE.Mesh(new THREE.PlaneGeometry(14, 12), glowMat('#5EC8FF', 1.1));
  door.position.set(0, 7, 19.2);
  s3.add(door);
  if (ctx.portrait) s3.rotation.y = Math.PI / 2;
  kit.at('s3', mergeGroup(s3), 3);

  const crane = new THREE.Group();
  const yel = new THREE.MeshStandardMaterial({ color: 0xf2b632, roughness: 0.5, metalness: 0.3 });
  for (const dz of [-14, 14]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(3, 52, 3), yel);
    leg.position.set(0, 26, dz);
    crane.add(leg);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(70, 4, 4), yel);
  beam.position.set(-14, 52, 0);
  crane.add(beam);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(8, 6, 8), yel);
  cab.position.set(-34, 47, 0);
  crane.add(cab);
  const P = PL.data;
  const w = P.w ?? 0;
  const d = P.d ?? 0;
  crane.position.set(
    ctx.portrait ? P.x - w / 2 - 6 : P.x + w / 2 + 6,
    Y.plaza,
    ctx.portrait ? P.z + d / 2 + 10 : P.z - d / 2 + 10,
  );
  if (ctx.portrait) crane.rotation.y = Math.PI / 2;
  const merged = mergeGroup(crane);
  merged.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });
  ctx.add(merged);
  const tip = kit.blinker('#ff4d5e', 2, 8);
  tip.position.copy(new THREE.Vector3(-48, 55, 0).applyEuler(merged.rotation).add(merged.position));
  ctx.add(tip);
  kit.beacons.push({ kind: 'blink', sp: tip, ph: 2.4 });
}
