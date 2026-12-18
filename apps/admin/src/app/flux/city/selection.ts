import * as THREE from 'three';
import { type Ctx } from './base';
import { type CityData } from './city-data';
import { Y, type ServiceKey } from './places';
import { type Building } from './towers';

export interface Focus {
  target: THREE.Vector3;
}

/**
 * La sélection : un anneau au sol, un faisceau, et pour une tour des arcs vers
 * ce qu'elle utilise (blancs) et ce qui l'utilise (dorés). Le reste de la
 * ville s'assombrit.
 */
export function createSelection(ctx: Ctx, data: CityData, buildings: Map<string, Building>) {
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 40, 1, true),
    new THREE.MeshBasicMaterial({
      map: ctx.beamTex,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
    }),
  );
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1, 0.06, 8, 64),
    new THREE.MeshBasicMaterial({ toneMapped: false, fog: false }),
  );
  ring.rotation.x = Math.PI / 2;
  beam.visible = ring.visible = false;
  let ringR = 1;
  const arcs = new THREE.Group();
  ctx.overlay.add(beam, ring, arcs);
  const dots: { curve: THREE.QuadraticBezierCurve3; sp: THREE.Mesh; t: number }[] = [];
  const dotGeo = new THREE.SphereGeometry(2.2, 10, 8);

  const arc = (a: THREE.Vector3, b: THREE.Vector3, color: string) => {
    const mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y = Math.max(a.y, b.y) + 40 + a.distanceTo(b) * 0.22;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    arcs.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(curve.getPoints(48)),
        new THREE.LineBasicMaterial({
          color: new THREE.Color(color).multiplyScalar(1.6),
          transparent: true,
          opacity: 0.9,
          toneMapped: false,
          fog: false,
        }),
      ),
    );
    const sp = new THREE.Mesh(
      dotGeo,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(3),
        toneMapped: false,
        fog: false,
      }),
    );
    arcs.add(sp);
    dots.push({ curve, sp, t: Math.random() });
  };

  const clearArcs = () => {
    for (const child of [...arcs.children]) {
      arcs.remove(child);
      if (child instanceof THREE.Line) {
        (child.geometry as THREE.BufferGeometry).dispose();
        (child.material as THREE.LineBasicMaterial).dispose();
      } else if (child instanceof THREE.Mesh) {
        (child.material as THREE.MeshBasicMaterial).dispose();
      }
    }
    dots.length = 0;
  };

  /** Applique la sélection ([id] d'un module, `svc:<clé>` d'un service, ou rien) ; rend le point à viser. */
  const apply = (sel: string | null): Focus | null => {
    clearArcs();
    const lit = new Set<string>();
    const named = new Set<string>();
    let target: THREE.Vector3 | null = null;
    let color = '#ffffff';
    let beamH = 0;
    if (sel !== null && !sel.startsWith('svc:')) {
      const b0 = buildings.get(sel);
      if (b0 !== undefined) {
        lit.add(sel);
        named.add(sel);
        data.liens
          .filter((l) => l.de === sel || l.vers === sel)
          .sort((a, b) => b.imports - a.imports)
          .forEach((l, i) => {
            const a = buildings.get(l.de);
            const b = buildings.get(l.vers);
            if (!a || !b) return;
            lit.add(l.de);
            lit.add(l.vers);
            if (i < 6) {
              named.add(l.de);
              named.add(l.vers);
            }
            arc(a.top, b.top, l.de === sel ? '#F4F0FB' : '#FFD58A');
          });
        target = b0.foot;
        ringR = Math.max(b0.fw, b0.fd) * 0.9;
        color = b0.color;
        beamH = b0.h + 60;
      }
    } else if (sel !== null) {
      const P = ctx.PL[sel.slice(4) as ServiceKey];
      target = new THREE.Vector3(P.x, Y.grass, P.z);
      ringR = (P.r ?? 40) * 0.8;
      color = P.color;
      beamH = 120;
    }
    for (const [id, b] of buildings) {
      const on = sel === null || target === null || lit.has(id);
      b.mat.color.copy(b.tint).multiplyScalar(on ? 1 : 0.32);
      b.mat.emissiveIntensity = b.emi * (on ? (id === sel ? 1.35 : 1) : 0.2);
      b.own.uCrown.value.copy(b.crown).multiplyScalar(on ? 1 : 0.25);
      b.rmat.color.setScalar(on ? 1 : 0.4);
      b.rmat.emissiveIntensity = on ? 1 : 0.2;
      if (b.lab) {
        b.lab.userData.want = named.has(id);
        b.lab.userData.prio = id === sel ? 6 : 4;
      }
    }
    beam.visible = ring.visible = target !== null;
    if (target === null) return null;
    ring.material.color.set(color).multiplyScalar(2.2);
    ring.position.set(target.x, target.y + 0.6, target.z);
    ring.scale.set(ringR, ringR, 1);
    beam.material.color.set(color).multiplyScalar(1.1);
    beam.scale.set(ringR * 0.7, beamH, ringR * 0.7);
    beam.position.set(target.x, target.y + beamH / 2, target.z);
    return { target };
  };

  /** Les points glissent sur les arcs, l'anneau respire. */
  const update = (now: number, dt: number) => {
    for (const d of dots) {
      d.t = (d.t + dt * 0.32) % 1;
      d.sp.position.copy(d.curve.getPoint(d.t));
    }
    if (ring.visible) {
      const s = 1 + 0.06 * Math.sin(now / 300);
      ring.scale.set(ringR * s, ringR * s, 1);
    }
  };

  return { apply, update, dispose: clearArcs };
}
