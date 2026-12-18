/** Un générateur pseudo-aléatoire à graine fixe : la ville est la même à chaque visite. */
export function seeded(seed = 1234567): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}
