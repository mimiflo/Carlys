/**
 * La géographie de la ville : quartiers (les applications), îlots (les
 * services) et ponts (les chemins de requête). Des constantes : elles
 * décrivent l'architecture, qui change par décision, pas à chaque commit.
 *
 * Repère : x vers la droite, z vers le spectateur. `w`/`d` = quartier pavé ;
 * l'île fait `ISL` de plus de chaque côté. `r` = rayon d'un îlot rond.
 */

export const COL = {
  api: '#A06BFF',
  mobile: '#FF8A4C',
  admin: '#FF5C9A',
  paquets: '#B8BFCF',
  nginx: '#7FD8FF',
  data: '#3EDC97',
} as const;

/** Les quatre quartiers bâtis, un par application du dépôt. */
export const APPLIS = ['mobile', 'admin', 'paquets', 'api'] as const;
export type Appli = (typeof APPLIS)[number];

/** Les îlots ronds des services (le port des données a son quartier). */
export const ILOTS = ['nginx', 'llm', 'stripe', 'sso', 'fcm', 'smtp', 'off'] as const;
export const QUARTIERS = [...APPLIS, 'data'] as const;
export const SERVICES = [
  'nginx',
  'postgres',
  'redis',
  's3',
  'llm',
  'stripe',
  'sso',
  'fcm',
  'smtp',
  'off',
] as const;
export type ServiceKey = (typeof SERVICES)[number];

export type Style = 'verre' | 'brique' | 'beton' | 'pierre';

export interface Place {
  x: number;
  z: number;
  /** Quartier pavé. */
  w?: number;
  d?: number;
  /** Îlot rond. */
  r?: number;
  color: string;
  nom: string;
  sub?: string;
  style?: Style;
  /** Service posé sur le quai du port des données. */
  dock?: boolean;
}

export const PLACES = {
  mobile: {
    x: -430,
    z: 110,
    w: 300,
    d: 250,
    color: COL.mobile,
    nom: 'Quartier Mobile',
    style: 'brique',
  },
  admin: {
    x: -420,
    z: -250,
    w: 230,
    d: 170,
    color: COL.admin,
    nom: 'Quartier Admin',
    style: 'beton',
  },
  paquets: {
    x: -170,
    z: -260,
    w: 110,
    d: 90,
    color: COL.paquets,
    nom: 'Place des contrats',
    style: 'pierre',
  },
  api: { x: 110, z: 0, w: 300, d: 280, color: COL.api, nom: 'Cité API', style: 'verre' },
  data: { x: 430, z: 0, w: 150, d: 330, color: COL.data, nom: 'Port des données' },
  nginx: { x: -170, z: 0, r: 55, color: COL.nginx, nom: 'Porte Nginx' },
  postgres: {
    x: 430,
    z: -105,
    nom: 'PostgreSQL',
    sub: 'base principale',
    color: '#3EDC97',
    dock: true,
  },
  redis: { x: 430, z: 5, nom: 'Redis', sub: 'cache et sessions', color: '#FF6B6B', dock: true },
  s3: { x: 430, z: 115, nom: 'Stockage S3', sub: 'photos et médias', color: '#5EC8FF', dock: true },
  llm: { x: 60, z: -340, r: 44, nom: 'IA du coach', sub: 'le phare Ollama', color: '#C58BFF' },
  stripe: { x: 270, z: -340, r: 44, nom: 'Stripe', sub: 'la banque', color: '#FFD58A' },
  sso: {
    x: -150,
    z: -450,
    r: 44,
    nom: 'Google et Apple',
    sub: "le poste d'identité",
    color: '#E6E1F2',
  },
  fcm: {
    x: -170,
    z: 340,
    r: 44,
    nom: 'Firebase FCM',
    sub: "l'antenne des notifications",
    color: '#FF6FAE',
  },
  smtp: { x: 120, z: 340, r: 44, nom: 'E-mails', sub: 'la poste SMTP', color: '#9FB4FF' },
  off: {
    x: 350,
    z: 330,
    r: 44,
    nom: 'Open Food Facts',
    sub: 'le marché couvert',
    color: '#9BE37A',
  },
} satisfies Record<string, Place>;

export type PlaceKey = keyof typeof PLACES;
export type Places = Record<PlaceKey, Place>;

/** Écran en hauteur : la ville se range en colonne. */
export const PORTRAIT: Partial<Record<PlaceKey, Partial<Place>>> = {
  llm: { x: -190, z: -660 },
  stripe: { x: 50, z: -680 },
  sso: { x: 270, z: -620 },
  data: { x: 120, z: -440, w: 360, d: 130 },
  postgres: { x: 0, z: -440 },
  redis: { x: 120, z: -440 },
  s3: { x: 240, z: -440 },
  off: { x: 300, z: -270 },
  api: { x: -70, z: -170, w: 300, d: 250 },
  paquets: { x: 220, z: -140, w: 120, d: 90 },
  smtp: { x: -300, z: 60 },
  nginx: { x: -60, z: 60 },
  admin: { x: 235, z: 110, w: 180, d: 200 },
  mobile: { x: -100, z: 310, w: 320, d: 250 },
  fcm: { x: -250, z: 540 },
};

/** Ponts : de, vers, point de passage, et `code` pour une passerelle d'imports. */
export const ROADS = {
  'mobile-nginx': ['mobile', 'nginx', [-245, 55], false],
  'admin-nginx': ['admin', 'nginx', [-250, -120], false],
  'nginx-api': ['nginx', 'api', [-40, 0], false],
  'api-postgres': ['api', 'postgres', [305, -100], false],
  'api-redis': ['api', 'redis', [305, 5], false],
  'api-s3': ['api', 's3', [305, 110], false],
  'api-llm': ['api', 'llm', [80, -255], false],
  'api-stripe': ['api', 'stripe', [230, -250], false],
  'api-sso': ['api', 'sso', [-20, -330], false],
  'api-fcm': ['api', 'fcm', [-40, 235], false],
  'fcm-mobile': ['fcm', 'mobile', [-265, 300], false],
  'api-smtp': ['api', 'smtp', [115, 255], false],
  'api-off': ['api', 'off', [300, 250], false],
  'admin-paquets': ['admin', 'paquets', [-262, -272], true],
  'paquets-api': ['paquets', 'api', [-60, -190], true],
} satisfies Record<string, [PlaceKey, PlaceKey, [number, number], boolean]>;

export type RoadKey = keyof typeof ROADS;

/** À quoi sert chaque service : le panneau le dit quand on le sélectionne. */
export const ROLE: Record<ServiceKey, string> = {
  nginx:
    "Porte d'entrée HTTPS : TLS, limites de débit et répartition vers les exemplaires de l'API.",
  postgres: 'La base principale, lue et écrite via Prisma.',
  redis: 'Cache, sessions, présence en ligne et limites de débit.',
  s3: 'Fichiers privés : photos de repas, médias du catalogue.',
  llm: 'Modèle servi par Ollama derrière une API compatible OpenAI : réponses du coach et lecture des photos de repas.',
  stripe: "Paiement des abonnements ; Stripe prévient l'API par webhooks signés.",
  fcm: "Notifications push envoyées par l'API, reçues par l'appli.",
  smtp: "Vérification d'adresse et mot de passe oublié.",
  sso: "L'appli obtient le jeton Google ou Apple, l'API le vérifie.",
  off: 'Produits scannés par code-barres.',
};

export const QUARTIER: Record<Appli, string> = {
  api: 'Cité API',
  mobile: 'Quartier Mobile',
  admin: 'Quartier Admin',
  paquets: 'Place des contrats',
};

/** Marge d'herbe autour d'un quartier. */
export const ISL = 23;
/** Altitudes : eau, pelouse, dalle des quartiers, tablier des ponts. */
export const Y = { water: -4, grass: 10, plaza: 13, deck: 11 } as const;

/** Les lieux de la ville, rangés en colonne sur un écran en hauteur. */
export function placesFor(portrait: boolean): Places {
  const out = {} as Places;
  for (const key of Object.keys(PLACES) as PlaceKey[]) {
    out[key] = { ...PLACES[key], ...(portrait ? PORTRAIT[key] : undefined) };
  }
  return out;
}
