import * as THREE from 'three';
import { type Ctx } from './base';
import { newCanvas } from './canvas';

export interface LabelData {
  size: [number, number];
  kind: 'zone' | 'svc' | 'bld';
  /** Une étiquette de tour ne s'affiche que si la sélection la demande. */
  want?: boolean;
  /** Priorité au chevauchement : la plus haute gagne. */
  prio?: number;
}

export type Label = THREE.Sprite & { userData: LabelData };

/**
 * Les étiquettes, dessinées dans un canevas : une pastille de couleur, un
 * nom, et un sous-titre facultatif. Elles gardent leur taille à l'écran.
 */
export function createLabels(ctx: Ctx, family: string) {
  const labels: Label[] = [];
  const make = (
    txt: string,
    color: string,
    px: number,
    weight: number,
    sub: string | null,
    kind: LabelData['kind'],
  ) => {
    const k = 2;
    const f1 = `${weight} ${px * k}px ${family}`;
    const f2 = `500 ${Math.round(px * 0.62) * k}px ${family}`;
    const [, probe] = newCanvas(1, 1);
    probe.font = f1;
    const w1 = probe.measureText(txt).width;
    probe.font = f2;
    const w2 = sub ? probe.measureText(sub).width : 0;
    const padX = px * 0.9 * k;
    const dot = px * 0.42 * k;
    const w = Math.ceil(Math.max(w1, w2) + padX * 2 + dot * 2.2);
    const h = Math.ceil(px * k * (sub ? 2.55 : 1.85));
    const [c, x] = newCanvas(w, h);
    const r = Math.min(h / 2, 18 * k);
    x.fillStyle = 'rgba(14,11,26,0.78)';
    x.strokeStyle = 'rgba(255,255,255,0.14)';
    x.lineWidth = 2;
    x.beginPath();
    x.moveTo(r, 1);
    x.arcTo(w - 1, 1, w - 1, h - 1, r);
    x.arcTo(w - 1, h - 1, 1, h - 1, r);
    x.arcTo(1, h - 1, 1, 1, r);
    x.arcTo(1, 1, w - 1, 1, r);
    x.fill();
    x.stroke();
    x.fillStyle = color;
    x.beginPath();
    x.arc(padX + dot / 2, sub ? h * 0.36 : h / 2, dot / 2, 0, 7);
    x.fill();
    x.textBaseline = 'middle';
    x.fillStyle = '#F4F0FB';
    x.font = f1;
    x.fillText(txt, padX + dot * 2.2, sub ? h * 0.37 : h / 2 + 1);
    if (sub) {
      x.font = f2;
      x.fillStyle = 'rgba(220,212,236,0.75)';
      x.fillText(sub, padX + dot * 2.2, h * 0.72);
    }
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    t.minFilter = THREE.LinearFilter;
    t.anisotropy = ctx.maxAniso;
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: t,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    ) as Label;
    sp.userData = { size: [w / k, h / k], kind };
    sp.renderOrder = 30;
    sp.center.set(0.5, 0);
    labels.push(sp);
    ctx.overlay.add(sp);
    return sp;
  };

  /** Masque toute étiquette qui en chevauche une plus importante, ou qui sort de l'écran. */
  const declutter = (camera: THREE.OrthographicCamera, w: number, h: number, scale: number) => {
    const k = Math.pow(camera.zoom, 0.25) * scale;
    const v = new THREE.Vector3();
    const kept: [number, number, number, number][] = [];
    const candidates = labels
      .filter((sp) => sp.userData.kind !== 'bld' || sp.userData.want === true)
      .sort((a, b) => (b.userData.prio ?? 2) - (a.userData.prio ?? 2));
    for (const sp of candidates) {
      v.copy(sp.position).project(camera);
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      const rw = sp.userData.size[0] * k;
      const rh = sp.userData.size[1] * k;
      const r: [number, number, number, number] = [
        x - rw / 2 - 3,
        y - rh - 3,
        x + rw / 2 + 3,
        y + 3,
      ];
      const off = r[2] < 0 || r[0] > w || r[3] < 0 || r[1] > h;
      const clash = kept.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
      sp.visible = !off && !clash;
      if (sp.visible) kept.push(r);
    }
    for (const sp of labels)
      if (sp.userData.kind === 'bld' && sp.userData.want !== true) sp.visible = false;
  };

  /** Taille constante à l'écran, légèrement réduite quand on zoome. */
  const rescale = (k: number) => {
    for (const sp of labels) sp.scale.set(sp.userData.size[0] * k, sp.userData.size[1] * k, 1);
  };

  return { labels, make, declutter, rescale };
}

export type Labels = ReturnType<typeof createLabels>;
