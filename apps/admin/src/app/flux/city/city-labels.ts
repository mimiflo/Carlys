import { type Ctx } from './base';
import { type Labels } from './labels';
import { ISL, QUARTIERS, SERVICES, type ServiceKey, Y } from './places';
import { type Building } from './towers';

/** Hauteur de l'étiquette au-dessus de chaque monument. */
const TOP: Record<ServiceKey, number> = {
  nginx: 66,
  postgres: 60,
  redis: 32,
  s3: 38,
  llm: 80,
  stripe: 42,
  sso: 46,
  fcm: 82,
  smtp: 34,
  off: 30,
};

/**
 * Les étiquettes : le nom de chaque quartier au bord de son île, celui de
 * chaque service au-dessus de son monument (avec ce qu'il est, sur grand
 * écran), et celui de chaque tour, qui ne paraît qu'à la sélection.
 */
export function buildLabels(ctx: Ctx, labels: Labels, buildings: Map<string, Building>): void {
  for (const key of QUARTIERS) {
    const P = ctx.PL[key];
    const sp = labels.make(P.nom, P.color, 15.5, 700, null, 'zone');
    sp.position.set(P.x, Y.plaza + 6, P.z + (P.d ?? 0) / 2 + ISL + 8);
    sp.userData.prio = 3;
  }
  for (const key of SERVICES) {
    const P = ctx.PL[key];
    const sp = labels.make(P.nom, P.color, 12.5, 600, ctx.small ? null : (P.sub ?? null), 'svc');
    sp.position.set(P.x, Y.grass + TOP[key], P.z);
  }
  for (const b of buildings.values()) {
    const sp = labels.make(b.m.nom, b.color, 12.5, 600, null, 'bld');
    sp.position.copy(b.top).setY(b.top.y + 6);
    sp.visible = false;
    sp.userData.want = false;
    b.lab = sp;
  }
}
