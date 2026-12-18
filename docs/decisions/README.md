# Décisions d'architecture (ADR)

Ce dossier contient les **Architecture Decision Records** (ADR) de Carlys : chaque
décision structurante y est consignée avec son contexte, les alternatives étudiées
et les conséquences assumées. Les ADR servent trois objectifs :

- **Mémoire du projet** — comprendre *pourquoi* un choix a été fait, pas seulement
  *ce qui* a été choisi, même des années plus tard.
- **Embarquement** — un nouveau contributeur lit les ADR et connaît les fondations
  du projet sans avoir à interroger l'équipe.
- **Discipline** — remettre en cause une décision passe par un nouvel ADR qui
  remplace l'ancien, jamais par une dérive silencieuse du code.

Une décision acceptée n'est pas gravée dans le marbre : elle est **valable tant
qu'aucun ADR ultérieur ne la remplace**.

## Format

Chaque ADR est un fichier Markdown numéroté (`NNNN-titre-court.md`) qui suit
exactement ce gabarit :

```markdown
# ADR NNNN — Titre de la décision

## Statut
Acceptée — AAAA-MM

## Contexte
## Décision
## Raisons
## Avantages
## Inconvénients
## Conséquences
```

Les statuts possibles sont : `Proposée`, `Acceptée`, `Dépréciée` (avec un lien
vers l'ADR qui la remplace).

## Index des décisions

| ADR | Titre | Statut |
| --- | --- | --- |
| [0001](0001-use-flutter.md) | Flutter pour l'application mobile | Acceptée — 2026-08 |
| [0002](0002-use-nestjs.md) | NestJS pour l'API backend | Acceptée — 2026-08 |
| [0003](0003-use-postgresql.md) | PostgreSQL comme base de données principale | Acceptée — 2026-08 |
| [0004](0004-use-modular-monolith.md) | Monolithe modulaire plutôt que microservices | Acceptée — 2026-08 |
| [0005](0005-use-offline-first.md) | Architecture offline-first pour le mobile | Acceptée — 2026-08 |
| [0006](0006-use-entitlements.md) | Entitlements côté serveur pour les abonnements | Acceptée — 2026-08 |
| [0007](0007-use-riverpod.md) | Riverpod pour l'état et l'injection de dépendances Flutter | Acceptée — 2026-08 |
| [0008](0008-use-drift.md) | Drift (SQLite) pour la persistance locale mobile | Acceptée — 2026-08 |
| [0009](0009-use-object-storage-for-media.md) | Stockage objet pour les médias, administrés depuis le back-office | Acceptée — 2026-08 |
| [0010](0010-coach-fournisseur-compatible-openai.md) | Fournisseur du coach IA : un réglage, Mistral gratuit par défaut | Acceptée — 2026-09 (décision 2 remplacée par 0011 ; Anthropic retiré le 2026-10-03) |
| [0011](0011-coach-qwen3-sur-le-serveur.md) | Coach IA : Qwen3-4B sur notre serveur, servi par Ollama | Acceptée — 2026-09 |
| [0012](0012-coach-reponse-en-flux.md) | Coach IA : la réponse s'écrit en direct (SSE) | Acceptée — 2026-09 |
| [0013](0013-coach-passerelle-ia.md) | Coach IA : une passerelle devant le modèle (file, workers, annulation) | Acceptée — 2026-09 (repli cloud retiré le 2026-10-03) |
| [0014](0014-coach-actions-garanties.md) | Coach IA : proposer et créer une séance, garanti par l'orchestration | Acceptée — 2026-10 |
| [0015](0015-scan-assiette-modele-de-vision.md) | Scan d'assiette : le modèle de vision reconnaît, la base CIQUAL calcule | Acceptée — 2026-10 |
| [0016](0016-energie-calculee-aliments-ciqual.md) | L'énergie des aliments CIQUAL qui n'en publient pas, calculée depuis leurs macros | Acceptée — 2026-10 |
| [0017](0017-configuration-versionnee.md) | La configuration du serveur versionnée, le `.env` réduit aux secrets | Acceptée — 2026-10 |
| [0018](0018-flux-en-direct.md) | Flux en direct : la ville de l'admin écoute l'API | Proposée — 2026-12 |

## Ajouter un ADR

1. Copier le gabarit ci-dessus dans `docs/decisions/NNNN-titre-court.md`, en
   prenant le **prochain numéro libre** (numérotation continue, jamais réutilisée).
2. Rédiger le contexte **avant** la décision : le problème doit être compréhensible
   sans connaître la solution retenue.
3. Lister honnêtement les alternatives écartées et les inconvénients du choix —
   un ADR sans inconvénient est un ADR incomplet.
4. Ouvrir une pull request ; l'ADR passe en statut `Acceptée` une fois la PR
   fusionnée, avec le mois de la décision.
5. Ajouter la ligne correspondante dans l'index de ce README.
6. Si l'ADR remplace une décision existante, passer l'ancien ADR en `Dépréciée`
   avec un lien vers le nouveau — ne jamais supprimer ni réécrire un ADR accepté.
