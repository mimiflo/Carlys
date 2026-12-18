#!/usr/bin/env python3
"""Plan de la ville du « Flux en direct » (page /flux de l'admin, ADR 0018).

    python3 scripts/ville_du_code.py   # écrit apps/admin/src/app/flux/city/ville.json

Les tours de la ville sont les modules du dépôt, tels que la carte du code les
voit (`construire()` de `carte_du_code.py`, sur le graphe de graphify) :
une tour par module, haute comme ses lignes, reliée à ceux qu'elle importe.
S'y ajoute, pour la Cité API, le module qui sert chaque préfixe de route
(`@Controller('…')`) : quand une requête passe, sa tour s'allume.

Le fichier est VERSIONNÉ : la console ne dépend pas de graphify. À rejouer
après un chantier qui ajoute, supprime ou renomme des modules ou des routes,
comme la « Carte du code Carlys » (CLAUDE.md, section Graphify).
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from carte_du_code import RACINE, construire  # noqa: E402

SORTIE = RACINE / "apps/admin/src/app/flux/city/ville.json"
MODULES_API = RACINE / "apps/api/src/modules"
# `@Controller('admin/traffic')` ou `@Controller({ path: 'internal/ai', … })`.
CONTROLEUR = re.compile(r"""@Controller\(\s*(?:\{[^}]*?\bpath:\s*)?['"]([^'"]*)['"]""")


def prefixes_des_routes() -> dict[str, str]:
    """Préfixe de contrôleur → module de l'API qui le sert (`api:<module>`)."""
    routes: dict[str, str] = {}
    for fichier in sorted(MODULES_API.rglob("*.controller.ts")):
        module = fichier.relative_to(MODULES_API).parts[0]
        for prefixe in CONTROLEUR.findall(fichier.read_text(encoding="utf-8")):
            if prefixe:
                routes.setdefault(prefixe.strip("/"), f"api:{module}")
    return dict(sorted(routes.items()))


def main() -> None:
    carte = construire()
    # Ni commit ni date : la page ne les montre pas, et le fichier ne change
    # ainsi que lorsque le code change.
    plan = {
        "modules": [
            {
                "id": m["id"],
                "appli": m["appli"],
                "nom": m["nom"],
                "lignes": m["lignes"],
                "fichiers": len(m["fichiers"]),
            }
            for m in carte["modules"]
        ],
        "liens": carte["liens"],
        "routes": prefixes_des_routes(),
    }
    SORTIE.write_text(json.dumps(plan, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Plan de la ville écrit : {SORTIE.relative_to(RACINE)} "
          f"({len(plan['modules'])} tours, {len(plan['routes'])} préfixes de route)")


if __name__ == "__main__":
    main()
