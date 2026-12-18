import { type CodeModule } from './districts';

/** Une dépendance entre deux modules : tant d'imports de l'un vers l'autre. */
export interface CodeLink {
  de: string;
  vers: string;
  imports: number;
}

/**
 * Le plan de la ville, écrit par `scripts/ville_du_code.py` dans `ville.json` :
 * les modules du dépôt (une tour chacun), leurs dépendances, et le module de
 * l'API qui sert chaque préfixe de route (la tour qui s'allume).
 */
export interface CityData {
  modules: CodeModule[];
  liens: CodeLink[];
  routes: Record<string, string>;
}
