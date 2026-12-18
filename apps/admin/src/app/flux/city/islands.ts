import * as THREE from 'three';
import { type Ctx } from './base';
import { type DistrictLayout } from './districts';
import { type Materials } from './materials';
import { districtPlan, type Spots } from './plans';
import { ILOTS, ISL, type PlaceKey, QUARTIERS, Y } from './places';
import { padPlan, portPlan } from './port-plan';
import { circle, rounded, slab } from './shapes';

/**
 * Les îles : un socle de roche couvert de pelouse, une dalle pavée qui porte
 * le plan dessiné (quartiers), ou une place ronde (îlots des services).
 */
export function buildIslands(
  ctx: Ctx,
  mats: Materials,
  layouts: Partial<Record<PlaceKey, DistrictLayout>>,
  spots: Spots,
): void {
  const { PL, add } = ctx;
  for (const key of QUARTIERS) {
    const place = PL[key];
    const w = place.w ?? 0;
    const d = place.d ?? 0;
    const P = { ...place, w, d };
    const island = slab(
      rounded(w + ISL * 2, d + ISL * 2, 40),
      Y.grass,
      Y.water - 1,
      mats.grassMat(),
      mats.M.rock,
      3,
    );
    island.position.set(P.x, 0, P.z);
    add(island);
    const layout = layouts[key];
    const plan = layout ? districtPlan(ctx, layout, spots, ctx.small) : portPlan(ctx, P, spots);
    const xf = new THREE.Vector4(1 / w, 1 / d, 0.5, 0.5);
    const plaza = slab(
      rounded(w, d, 24),
      Y.plaza,
      Y.plaza - 3,
      mats.plazaMat(P.color, plan.plan, plan.lum, xf),
      mats.M.curb,
    );
    plaza.position.set(P.x, 0, P.z);
    add(plaza);
    const outline = rounded(w, d, 24)
      .getSpacedPoints(160)
      .map((p) => new THREE.Vector3(P.x + p.x, Y.plaza + 0.35, P.z + p.y));
    add(
      new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(outline),
        ctx.glowLine(P.color, 1.6),
      ),
    );
  }
  const pad = padPlan(ctx);
  for (const key of ILOTS) {
    const P = PL[key];
    const r = P.r ?? 44;
    const island = slab(circle(r), Y.grass, Y.water - 1, mats.grassMat(0xd9e8c8), mats.M.rock, 3);
    island.position.set(P.x, 0, P.z);
    add(island);
    const rp = r * 0.58;
    const xf = new THREE.Vector4(1 / (2 * rp), 1 / (2 * rp), 0.5, 0.5);
    const plaza = slab(
      circle(rp),
      Y.grass + 1.2,
      Y.grass,
      mats.plazaMat(P.color, pad.plan, pad.lum, xf),
      mats.M.curb,
    );
    plaza.position.set(P.x, 0, P.z);
    add(plaza);
  }
}
