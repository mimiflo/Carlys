/**
 * Les trois ambiances de la ville (jour, soir, nuit) et le mode « Auto », qui
 * suit l'heure de l'appareil. Les valeurs ont été réglées à l'œil sur
 * three.js r147 (ADR 0018) : les recopier telles quelles.
 */

export const AMBIANCES = ['jour', 'soir', 'nuit'] as const;
export type Ambiance = (typeof AMBIANCES)[number];
export type ChoixAmbiance = Ambiance | 'auto';

export interface Preset {
  /** Ciel des reflets : haut, milieu, horizon, sous l'horizon. */
  sky: [string, string, string, string];
  sunSky: string;
  sunK: number;
  sunDir: [number, number, number];
  sun: string;
  sunI: number;
  hemiSky: string;
  hemiGround: string;
  hemiI: number;
  fill: string;
  fillI: number;
  exposure: number;
  /** Halo : force, rayon, seuil. */
  bloom: [number, number, number];
  deep: string;
  shallow: string;
  foam: string;
  refl: number;
  rough: number;
  glass: number;
  fog: string;
  fogN: number;
  fogF: number;
  /** Fenêtres, part allumée, couronnes, lampadaires, néons, globes, halos, phare, projecteurs, nuages. */
  win: number;
  lit: number;
  crown: number;
  lamp: number;
  glow: number;
  bulb: number;
  pts: number;
  beam: number;
  plights: number;
  cloud: number;
}

export const AMB: Record<Ambiance, Preset> = {
  jour: {
    sky: ['#4f80c6', '#9fc3ec', '#f3dfc6', '#6f8296'],
    sunSky: '#fff2d8',
    sunK: 1.0,
    sunDir: [-0.46, 0.8, 0.4],
    sun: '#fff1df',
    sunI: 2.45,
    hemiSky: '#d2e0ff',
    hemiGround: '#5e6a4b',
    hemiI: 0.9,
    fill: '#c6d4ff',
    fillI: 0.35,
    exposure: 0.96,
    bloom: [0.26, 0.4, 0.98],
    deep: '#25394e',
    shallow: '#3d8a93',
    foam: '#ffffff',
    refl: 0.3,
    rough: 0.09,
    glass: 1.8,
    fog: '#b9cfe8',
    fogN: 2000,
    fogF: 5600,
    win: 0.1,
    lit: 0.2,
    crown: 0.55,
    lamp: 0.0,
    glow: 0.55,
    bulb: 0.2,
    pts: 0.0,
    beam: 0.07,
    plights: 0.0,
    cloud: 0.42,
  },
  soir: {
    sky: ['#22184a', '#5b3263', '#f08f5c', '#2a1d36'],
    sunSky: '#ffb07a',
    sunK: 1.0,
    sunDir: [-0.76, 0.34, 0.55],
    sun: '#ffb48a',
    sunI: 2.35,
    hemiSky: '#8f87c8',
    hemiGround: '#3b2b3a',
    hemiI: 0.72,
    fill: '#8d98ff',
    fillI: 0.45,
    exposure: 1.05,
    bloom: [0.68, 0.55, 0.9],
    deep: '#262457',
    shallow: '#4b4384',
    foam: '#f0c4b8',
    refl: 0.38,
    rough: 0.12,
    glass: 1.0,
    fog: '#3d2d5e',
    fogN: 1800,
    fogF: 5000,
    win: 0.8,
    lit: 0.52,
    crown: 1.0,
    lamp: 0.72,
    glow: 1.0,
    bulb: 1.0,
    pts: 0.55,
    beam: 0.38,
    plights: 0.6,
    cloud: 0.1,
  },
  nuit: {
    sky: ['#05060f', '#0d1233', '#22306a', '#05060d'],
    sunSky: '#aab9ff',
    sunK: 0.45,
    sunDir: [-0.3, 0.8, 0.5],
    sun: '#9db3ff',
    sunI: 0.62,
    hemiSky: '#3a4c8a',
    hemiGround: '#0c0b17',
    hemiI: 0.52,
    fill: '#6f7cff',
    fillI: 0.22,
    exposure: 1.12,
    bloom: [0.95, 0.6, 0.8],
    deep: '#0e1640',
    shallow: '#1b2a62',
    foam: '#7088d8',
    refl: 0.5,
    rough: 0.14,
    glass: 0.75,
    fog: '#0b1028',
    fogN: 1700,
    fogF: 4800,
    win: 1.2,
    lit: 0.74,
    crown: 1.35,
    lamp: 1.15,
    glow: 1.25,
    bulb: 1.25,
    pts: 0.8,
    beam: 0.6,
    plights: 1.0,
    cloud: 0.0,
  },
};

export const LIBELLE_AMBIANCE: Record<ChoixAmbiance, string> = {
  auto: 'Auto',
  jour: 'Jour',
  soir: 'Soir',
  nuit: 'Nuit',
};

const JOUR_MS = 86_400_000;

/**
 * L'ambiance de l'heure : lever et coucher du soleil approchés à 45° nord
 * (la Drôme), heure d'été comprise. Une heure autour de chacun est « soir ».
 */
export function autoAmbiance(date: Date = new Date()): Ambiance {
  const heure = date.getHours() + date.getMinutes() / 60;
  const debutAnnee = new Date(date.getFullYear(), 0, 0);
  const jourAnnee = Math.floor((date.getTime() - debutAnnee.getTime()) / JOUR_MS);
  const declinaison = ((23.44 * Math.PI) / 180) * Math.sin((2 * Math.PI * (284 + jourAnnee)) / 365);
  const latitude = (45 * Math.PI) / 180;
  const demiJour =
    (Math.acos(Math.max(-1, Math.min(1, -Math.tan(latitude) * Math.tan(declinaison)))) * 12) /
    Math.PI;
  const janvier = new Date(date.getFullYear(), 0, 1).getTimezoneOffset();
  const juillet = new Date(date.getFullYear(), 6, 1).getTimezoneOffset();
  const midi = 12.6 + (date.getTimezoneOffset() < Math.max(janvier, juillet) ? 1 : 0);
  const lever = midi - demiJour;
  const coucher = midi + demiJour;
  if (heure > lever + 0.9 && heure < coucher - 0.9) return 'jour';
  if (heure > lever - 0.6 && heure < coucher + 0.7) return 'soir';
  return 'nuit';
}
