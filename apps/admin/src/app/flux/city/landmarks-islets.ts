import * as THREE from 'three';
import { type LandmarkKit } from './landmarks';
import { Y } from './places';
import { mergeGroup } from './shapes';

type Part = [THREE.BufferGeometry, THREE.Material, [number, number, number]];

function group(parts: Part[]): THREE.Group {
  const g = new THREE.Group();
  for (const [geo, mat, [x, y, z]] of parts) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    g.add(m);
  }
  return g;
}

function gable(half: number, height: number, depth: number): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-half, 0);
  s.lineTo(half, 0);
  s.lineTo(0, height);
  s.lineTo(-half, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Les îlots des services tiers : banque, antenne, poste, poste d'identité, marché couvert. */
export function buildIslets(kit: LandmarkKit): void {
  const { ctx } = kit;
  const { PL, glowMat, texOf, rnd } = ctx;

  // Stripe : la banque à colonnes.
  {
    const marble = new THREE.MeshStandardMaterial({ color: 0xeee6d3, roughness: 0.45 });
    const parts: Part[] = [
      [new THREE.BoxGeometry(46, 3, 34), marble, [0, 1.5, 0]],
      [new THREE.BoxGeometry(42, 3, 30), marble, [0, 4.5, 0]],
      [new THREE.BoxGeometry(34, 20, 18), marble, [0, 16, -3]],
      [new THREE.BoxGeometry(40, 3, 28), marble, [0, 27.5, 0]],
      [gable(21, 9, 28), marble, [0, 29, 0]],
      [new THREE.BoxGeometry(40.5, 1.2, 28.5), glowMat('#FFD58A', 1.8), [0, 26, 0]],
    ];
    for (let i = 0; i < 6; i++)
      parts.push([new THREE.CylinderGeometry(1.8, 2, 20, 14), marble, [-15 + i * 6, 16, 11]]);
    kit.at('stripe', mergeGroup(group(parts)), 1.2);
    kit.spot('#FFD58A', PL.stripe.x + 6, Y.grass + 14, PL.stripe.z + 34, 120, 2.6);
  }

  // Firebase : l'antenne (des ondes à chaque notification).
  {
    const g = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({
      color: 0xe9e4ee,
      roughness: 0.5,
      metalness: 0.4,
    });
    const pink = new THREE.MeshStandardMaterial({ color: 0xff6fae, roughness: 0.5 });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.1, 70, 6), white);
      leg.position.set(Math.cos(a) * 5, 35, Math.sin(a) * 5);
      leg.rotation.set(Math.sin(a) * 0.08, 0, -Math.cos(a) * 0.08);
      g.add(leg);
    }
    for (let k = 1; k < 7; k++) {
      const r = new THREE.Mesh(
        new THREE.TorusGeometry(6.2 - k * 0.55, 0.45, 6, 16),
        k % 2 ? pink : white,
      );
      r.rotation.x = Math.PI / 2;
      r.position.y = k * 10;
      g.add(r);
    }
    const dish = new THREE.Mesh(
      new THREE.SphereGeometry(6, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2.6),
      white,
    );
    dish.rotation.x = -1.1;
    dish.position.set(0, 52, 4);
    g.add(dish);
    kit.at('fcm', mergeGroup(g), 1.2);
    const top = kit.blinker('#FF6FAE', 2.2, 14);
    top.position.set(PL.fcm.x, Y.grass + 74, PL.fcm.z);
    ctx.add(top);
    kit.beacons.push({ kind: 'blink', sp: top, ph: 1 });
  }

  // E-mails : la poste.
  {
    const wall = new THREE.MeshStandardMaterial({
      map: texOf('facade_brique', { rx: 0.7, ry: 0.5 }),
      emissiveMap: texOf('facade_brique_lum', { rx: 0.7, ry: 0.5 }),
      emissive: 0xffffff,
      emissiveIntensity: 0.9,
      roughness: 0.9,
      color: 0xc9cfff,
    });
    const sign = ctx.canvasTex(128, 96, (x, w, h) => {
      x.fillStyle = '#9FB4FF';
      x.fillRect(0, 0, w, h);
      x.strokeStyle = '#1b1f3a';
      x.lineWidth = 7;
      x.strokeRect(22, 22, w - 44, h - 44);
      x.beginPath();
      x.moveTo(22, 22);
      x.lineTo(w / 2, h / 2 + 4);
      x.lineTo(w - 22, 22);
      x.stroke();
    });
    const parts: Part[] = [
      [new THREE.BoxGeometry(34, 18, 24), wall, [0, 9, 0]],
      [
        gable(19, 11, 26),
        new THREE.MeshStandardMaterial({ color: 0x3d4a8a, roughness: 0.6 }),
        [0, 18, 0],
      ],
      [
        new THREE.PlaneGeometry(12, 9),
        new THREE.MeshBasicMaterial({ map: sign, toneMapped: false }),
        [0, 13, 12.2],
      ],
    ];
    kit.at('smtp', mergeGroup(group(parts)), 1.2);
    kit.out.postWall = wall;
  }

  // Google et Apple : le poste d'identité.
  {
    const w = new THREE.MeshStandardMaterial({ color: 0xf1eef7, roughness: 0.4, metalness: 0.2 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(9, 1.4, 12, 40), glowMat('#E6E1F2', 1.7));
    ring.position.y = 30;
    const key = new THREE.Mesh(
      new THREE.CylinderGeometry(2.2, 2.2, 1.5, 20),
      glowMat('#FFFFFF', 1.4),
    );
    key.rotation.x = Math.PI / 2;
    key.position.y = 30;
    const g = group([
      [new THREE.BoxGeometry(7, 40, 7), w, [-12, 20, 0]],
      [new THREE.BoxGeometry(7, 40, 7), w, [12, 20, 0]],
      [new THREE.BoxGeometry(10, 9, 8), w, [0, 4.5, 10]],
    ]);
    g.add(ring, key);
    kit.at('sso', mergeGroup(g), 1.2);
  }

  // Open Food Facts : le marché couvert (une serre).
  {
    const glass = new THREE.MeshStandardMaterial({
      color: 0xbff2b0,
      transparent: true,
      opacity: 0.35,
      roughness: 0.08,
      metalness: 0.1,
      emissive: 0x2c6b2a,
      emissiveIntensity: 0.6,
      depthWrite: false,
    });
    const frame = new THREE.MeshStandardMaterial({ color: 0xf4f6f0, roughness: 0.5 });
    const roof = gable(14, 10, 40);
    roof.rotateY(Math.PI / 2);
    const parts: Part[] = [
      [new THREE.BoxGeometry(40, 16, 26), glass, [0, 8, 0]],
      [roof, glass, [0, 16, 0]],
    ];
    for (let i = 0; i < 6; i++) {
      parts.push([new THREE.BoxGeometry(0.8, 26, 0.8), frame, [-20 + i * 8, 13, 13]]);
      parts.push([new THREE.BoxGeometry(0.8, 26, 0.8), frame, [-20 + i * 8, 13, -13]]);
    }
    const plants = [0, 1, 2, 3].map(
      (k) =>
        new THREE.MeshStandardMaterial({
          color: new THREE.Color().setHSL(0.27 + k * 0.025, 0.55, 0.3 + k * 0.04),
          flatShading: true,
        }),
    );
    for (let i = 0; i < 14; i++) {
      parts.push([
        new THREE.IcosahedronGeometry(2.6 + rnd() * 2, 0),
        plants[i % 4] ?? frame,
        [-16 + rnd() * 32, 3 + rnd() * 4, -9 + rnd() * 18],
      ]);
    }
    kit.at('off', mergeGroup(group(parts)), 1.2);
  }
}
