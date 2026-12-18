/**
 * Les textures de la ville : WebP, 650 Kio en tout (chacune au moins aussi
 * fidèle à son original procédural que l'ancien JPEG, pour moitié moins
 * d'octets).
 *
 * Référencées par `new URL(…, import.meta.url)` plutôt que posées dans
 * `public/` : le build les copie sous un nom haché par leur contenu
 * (`/_next/static/media/…`), servi avec un cache d'un an `immutable`. Le
 * navigateur ne les redemande plus à chaque visite, et une texture modifiée
 * change d'adresse d'elle-même. Un `import` d'image ferait de même, mais
 * ajouterait au JavaScript une vignette floue par texture, inutile ici.
 */
export const TEXTURE_URLS = {
  eau_normal: new URL('./textures/eau_normal.webp', import.meta.url).href,
  facade_beton: new URL('./textures/facade_beton.webp', import.meta.url).href,
  facade_beton_lum: new URL('./textures/facade_beton_lum.webp', import.meta.url).href,
  facade_beton_rug: new URL('./textures/facade_beton_rug.webp', import.meta.url).href,
  facade_brique: new URL('./textures/facade_brique.webp', import.meta.url).href,
  facade_brique_lum: new URL('./textures/facade_brique_lum.webp', import.meta.url).href,
  facade_brique_rug: new URL('./textures/facade_brique_rug.webp', import.meta.url).href,
  facade_pierre: new URL('./textures/facade_pierre.webp', import.meta.url).href,
  facade_pierre_lum: new URL('./textures/facade_pierre_lum.webp', import.meta.url).href,
  facade_verre: new URL('./textures/facade_verre.webp', import.meta.url).href,
  facade_verre_lum: new URL('./textures/facade_verre_lum.webp', import.meta.url).href,
  herbe: new URL('./textures/herbe.webp', import.meta.url).href,
  nuages: new URL('./textures/nuages.webp', import.meta.url).href,
  paves: new URL('./textures/paves.webp', import.meta.url).href,
  paves_normal: new URL('./textures/paves_normal.webp', import.meta.url).href,
  roche: new URL('./textures/roche.webp', import.meta.url).href,
  roche_normal: new URL('./textures/roche_normal.webp', import.meta.url).href,
  route: new URL('./textures/route.webp', import.meta.url).href,
  route_normal: new URL('./textures/route_normal.webp', import.meta.url).href,
  toit_atlas: new URL('./textures/toit_atlas.webp', import.meta.url).href,
  toit_atlas_lum: new URL('./textures/toit_atlas_lum.webp', import.meta.url).href,
  toit_atlas_rug: new URL('./textures/toit_atlas_rug.webp', import.meta.url).href,
  tole: new URL('./textures/tole.webp', import.meta.url).href,
  tole_normal: new URL('./textures/tole_normal.webp', import.meta.url).href,
};
export type TextureName = keyof typeof TEXTURE_URLS;
