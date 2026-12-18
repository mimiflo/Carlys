# CLAUDE.md — Règles de développement Carlys

**Langue : tout message au propriétaire s'écrit en FRANÇAIS**, sans exception
— rapports, suivis de CI, notes d'attente compris (préférence actée le
3 octobre 2026).

## Le projet en cinq lignes

Carlys est une plateforme fitness SaaS : application mobile Flutter (offline-first),
API NestJS 11 (monolithe modulaire, Prisma 6 + PostgreSQL 17, Redis) et tableau de bord
admin Next.js 16, organisés en monorepo pnpm (`apps/*`, `packages/*` ; `apps/mobile`
est volontairement hors workspace JS). Le développement avance par **tranches verticales** :
chaque étape livre une fonctionnalité complète (base de données → API → mobile → admin → tests → docs),
jamais une couche horizontale isolée.

| Étape | Contenu | Statut |
| ----- | ------- | ------ |
| 1 | Fondation (monorepo, design system, infra, CI, observabilité) | **Faite** |
| 2 | Authentification (JWT access court + refresh rotatif hashé, Argon2id, sessions par appareil, détection de réutilisation) | **Faite** |
| 3 | Exercices (catalogue, seed 30+ exercices, cache Redis) | **Faite** |
| 4 | Séances (offline-first Drift + file de synchronisation idempotente) | **Faite** |
| 5 | Progression (records recalculés à la clôture, stats par période, mesures corporelles idempotentes) | **Faite** |
| 6 | Abonnements (entitlements côté serveur, RevenueCat possible, Stripe web, webhooks idempotents signés) | **Faite** |
| 7 | Administration (comptes admin séparés, RBAC par permissions, audit) | **Faite** |

## Commandes essentielles

Depuis la racine du dépôt :

```bash
pnpm install            # dépendances JS (workspace pnpm)
pnpm dev                # API (3000) + admin (3001) en parallèle
pnpm dev:api            # API seule
pnpm dev:admin          # admin seul
docker compose up -d    # infra locale : postgres, redis, mailpit, minio
docker compose down     # arrêt de l'infra

pnpm prisma:generate    # client Prisma
pnpm prisma:migrate     # prisma migrate dev (apps/api)
pnpm prisma:seed        # seed (apps/api)
```

**Vérification obligatoire avant tout commit** (TypeScript) :

```bash
pnpm build && pnpm format:check && pnpm lint && pnpm typecheck && pnpm test
# ou, équivalent en une commande :
./scripts/check.sh      # (le raccourci `pnpm check` existe aussi)
```

**Flutter** (`apps/mobile`, hors workspace pnpm) :

```bash
flutter pub get
dart run build_runner build   # Drift uniquement
flutter analyze         # bloquant, comme en CI
flutter test
./scripts/check_mobile.sh   # surensemble de la CI Flutter : jamais moins, parfois plus
flutter run --dart-define=CARLYS_FLAVOR=development --dart-define=CARLYS_API_BASE_URL=http://localhost:3000
```

**Infrastructure** (scripts du serveur, Nginx, compose, Dockerfile, workflows
mobiles de publication) :

```bash
./scripts/check_infra.sh    # rejoue infra-ci ; son en-tête dit ce qu'il exige
```

Les dossiers `android/` et `ios/` ne sont pas versionnés : ils se génèrent via
`./scripts/bootstrap_mobile.sh`. La CI (`.github/workflows/`) rejoue ces mêmes
vérifications : ne pousse jamais un commit qui ne passe pas localement.

## Graphe de code (Graphify)

Le dépôt se cartographie en graphe de connaissances interrogeable
(paquet PyPI `graphifyy`, CLI `graphify`) — extraction 100 % locale par
tree-sitter, aucun appel LLM, rien ne quitte la machine.

**Aucune commande à taper en session web** : le hook
`.claude/hooks/session-start.sh` installe le CLI, enregistre le skill
`/graphify` et (re)construit le graphe à l'ouverture de chaque session
Claude Code sur le web. Sur un poste local, l'installation reste manuelle
et facultative :

```bash
uv tool install "graphifyy[sql]"   # ou : pipx install "graphifyy[sql]"
graphify install                   # enregistre le skill /graphify (une fois par machine)
graphify update .                  # (re)construit graphify-out/ — à refaire après gros changements
```

`graphify-out/` est **engendré, jamais versionné** (comme `android/` et les
`.g.dart`). Pour une question d'architecture ou de dépendances, interroger le
graphe AVANT de parcourir les fichiers coûte beaucoup moins de tokens :

```bash
graphify query "<question>" --budget 2000   # BFS sur le graphe
graphify god-nodes                          # les plaques tournantes du code
graphify affected "<symbole>"               # qui casse si ce nœud change
graphify explain "<nœud>"                   # un nœud et ses voisins
graphify path "A" "B"                       # le chemin le plus court entre deux nœuds
```

**La carte du code, pour le propriétaire.** `python3 scripts/carte_du_code.py`
(rejoué par le hook) écrit `graphify-out/carte.html` : les modules de l'API, du
mobile, de l'admin et des paquets, reliés par leurs imports, cliquables, en
français et au thème violet. Elle se publie en Artifact privé **« Carte du
code Carlys »** (`Artifact list` pour retrouver son lien), à republier au
MÊME lien après un chantier qui ajoute, supprime ou recâble des modules, ou
quand le propriétaire demande la carte. Les imports Dart y sont relus dans les
sources : le graphe ne les résout pas (ci-dessous).

**La ville du « Flux en direct »** (page `/flux` de l'admin, ADR 0018) tire
ses tours du même calcul : `python3 scripts/ville_du_code.py` écrit
`apps/admin/src/app/flux/city/ville.json`, VERSIONNÉ (la console ne dépend
pas de graphify). À rejouer dans le même commit que tout chantier qui ajoute,
supprime ou renomme des modules ou des routes de contrôleur.

**Le graphe est dense côté TypeScript, plat côté Dart.** Mesuré le 16 septembre
2026 sur `graphify-out/graph.json` (13 014 nœuds, 21 035 arêtes) :

| | nœuds | relations extraites |
| --- | --- | --- |
| `apps/api`, `apps/admin`, `packages` (TS) | 2 365 | `references` 1651, `contains` 1240, `imports` 1160, `imports_from` 1063, **`calls` 824**, `method` 712 |
| `apps/mobile` (Dart) | 7 039 | `defines` 6418, `imports` 3429, `references` 1829, `inherits` 527, `navigates` 63 — et **`calls` : 0** |

Conséquences, à connaître avant d'interpréter une réponse :

- **`affected "<symbole>"` sur du Dart est un FAUX NÉGATIF, jamais une preuve
  d'absence.** Sans arête `calls` et sans nœud `_callable` côté Dart (0 sur
  7 039), `affected "AppExplainable"` rend « No affected nodes found » alors que
  quatre fichiers en dépendent. Même chose pour `path` entre deux nœuds Dart.
- **Une arête `imports` Dart vise la chaîne d'import BRUTE, pas le fichier
  résolu.** Un même fichier porte donc plusieurs nœuds alias : le vrai
  (`source_file` renseigné) plus un alias `package:carlys_mobile/…` et un par
  chemin relatif distinct. Les dépendances inverses d'un fichier Dart se lisent
  en faisant l'**union des alias** :

  ```bash
  graphify affected "package:carlys_mobile/<chemin>/<fichier>.dart" --relation imports --depth 1
  graphify affected "../../<chemin relatif>/<fichier>.dart"          --relation imports --depth 1
  ```

- **`god-nodes` est un classement de l'API, pas du dépôt.** Le vrai pivot mobile,
  `design_system/design_system.dart` (258 importeurs, soit 210 des 459 fichiers de
  `lib/`), n'y figure pas. Et son rang 7, `_Body` (47 arêtes), est une **collision
  de normalisation** : 45 de ses arêtes sont les décorateurs `@Body()` de 21
  contrôleurs NestJS, rattachés à une classe Dart privée homonyme
  (`exercise_progression_screen.dart:55`) utilisée une seule fois.

**Le graphe SUGGÈRE, la source PROUVE.** Il cadre la question et donne le rayon
de casse côté TS ; toute conclusion se vérifie ensuite par lecture du fichier, et
une divergence se tranche toujours en faveur de la source.

**Fraîcheur.** Le hook ne rejoue `graphify update .` qu'à l'OUVERTURE de la
session : le graphe se périme dès le premier commit de la session. Le vérifier
coûte une commande, et `GRAPH_REPORT.md` porte aussi la réponse en tête :

```bash
test "$(git rev-parse HEAD)" = "$(python3 -c "import json;print(json.load(open('graphify-out/graph.json'))['built_at_commit'])")" \
  && echo "graphe à jour" || graphify update .
```

La version du CLI est épinglée dans `.claude/hooks/session-start.sh`
(`GRAPHIFY_VERSION`) : le hook la réinstalle si le conteneur en a une autre.

## Plugins de l'assistant (ponytail, agent-skills, claude-skills)

Deux plugins Claude Code et cinq skills de spécialiste sont **recopiés dans
`.claude/`** à un commit épinglé
par `./scripts/vendoriser_plugins_claude.sh`, parce qu'une session web ne
charge aucun plugin, alors qu'elle charge les skills, agents, commandes et
hooks du projet :

- **ponytail** : trois hooks (`.claude/settings.json`) injectent sa règle,
  « le code le plus court qui marche », à chaque session et à chaque
  sous-agent ; skills `/ponytail` (niveau `lite|full|ultra`), `/ponytail-review`,
  `/ponytail-audit`, `/ponytail-debt`.
- **agent-skills** : 25 skills d'ingénierie (`/test-driven-development`,
  `/security-and-hardening`, `/performance-optimization`…), 4 agents
  (`code-reviewer`, `security-auditor`, `test-engineer`,
  `web-performance-auditor`) et 9 commandes `/agent-skills-<phase>`.
- **claude-skills** (jeffallan, 5 sur 67, choisies le 3 octobre 2026 pour
  NOTRE pile et parce qu'agent-skills ne les couvre pas) : `flutter-expert`,
  `nestjs-expert`, `postgres-pro`, `playwright-expert`, `prompt-engineer`.
  Leurs exemples parlent TypeORM, Bloc, Material, `npm` : ici c'est Prisma,
  Riverpod, le design system Carlys et pnpm, et les conventions du dépôt
  l'emportent sur tout exemple.

**Ce fichier prime sur eux.** Tout ce qu'il exige — tests de la section
« Qualité exigée », migrations, docs, états, design system, couches
contrôleur → use case → repository — est une demande explicite, que ponytail
ne « simplifie » jamais. Ponytail rogne ce que personne n'a demandé ; il ne
rogne pas ce qui est écrit ici.

**Le propriétaire ne tape aucune commande** (décision du 27 septembre 2026) :
c'est à l'assistant de déclencher lui-même le bon outil, sans attendre qu'on
le lui demande, et de dire en une ligne lequel il a utilisé et ce qu'il en
retient. La correspondance à suivre :

| Situation | Outil à lancer soi-même |
| --- | --- |
| Toute question d'architecture, de dépendance, de rayon de casse | `graphify query / affected` (section Graphify), AVANT de parcourir les fichiers |
| Fonctionnalité nouvelle ou demande floue | `spec-driven-development` puis `planning-and-task-breakdown` ; livrer en tranches par `incremental-implementation` |
| Logique nouvelle, bogue à corriger | `test-driven-development` : le test qui échoue d'abord (pour un bogue, il reproduit le signalement) |
| Test, build ou CI rouge, comportement inexpliqué | `debugging-and-error-recovery` : cause racine, pas symptôme |
| Auth, abonnements et webhooks, données personnelles, envois de fichiers | `security-and-hardening` pendant, agent `security-auditor` sur le diff avant le commit |
| Lenteur, requêtes, listes, démarrage de l'appli | `performance-optimization` : mesurer avant et après ; `postgres-pro` pour une requête ou un index (`EXPLAIN (ANALYZE, BUFFERS)`) ; agent `web-performance-auditor` pour l'admin |
| Écran mobile ou page admin | `frontend-ui-engineering` (+ `flutter-expert` côté mobile), sous le design system Carlys et le thème violet, qui priment |
| Route ou contrat d'API | `api-and-interface-design` et `nestjs-expert` ; migration qui renomme ou supprime : `deprecation-and-migration` |
| Tests de bout en bout de l'admin | `playwright-expert` (Chromium préinstallé) |
| Prompts, outils ou évaluation du coach IA | `prompt-engineer` : une modification à la fois, mesurée sur le banc du coach |
| Workflows GitHub, scripts serveur | `ci-cd-and-automation` ; journaux et métriques : `observability-and-instrumentation` |
| Décision d'architecture ou comportement visible changé | `documentation-and-adrs` |
| **Avant tout commit non trivial** | agent `code-reviewer` sur le diff (cinq axes) et `ponytail-review` (sur-ingénierie) ; agent `test-engineer` si les tests paraissent minces. Corriger ce qu'ils trouvent de réel avant de commiter |
| Découper et commiter | `git-workflow-and-versioning` : commits atomiques, un sujet chacun |
| Avant de pousser sur `production` | `shipping-and-launch` (liste de mise en production, retour arrière) |
| Demande d'optimisation, ou tous les grands chantiers | `ponytail-audit` sur le dépôt, puis `ponytail-debt` pour les raccourcis laissés en suspens |

Trois skills ne s'appliquent PAS ici telles quelles :
`constraint-driven-development` (le contrat de qualité, c'est CE fichier : pas
de `CONSTRAINTS.md`), `browser-testing-with-devtools` (aucun serveur MCP
Chrome DevTools : l'admin se teste avec Playwright, Chromium est préinstallé)
et `interview-me` (le propriétaire n'est pas développeur : une seule question
à la fois, et seulement pour une vraie décision produit).

## Photos et illustrations : ChatGPT, sans demander

**Une maquette demande une photo qui n'existe pas dans `assets/` ? On la
génère avec ChatGPT** (préférence propriétaire actée le 7 octobre 2026) —
jamais un dessin par code, jamais une photo de banque d'images, et le
propriétaire n'a pas à fournir l'image. Le CLI `codex` est installé et
connecté au compte ChatGPT ; son skill `imagegen` (outil `image_gen`) pose
l'image dans `~/.codex/generated_images/` :

```bash
cd <dossier du scratchpad> && codex exec -m <modèle> --skip-git-repo-check \
  --sandbox workspace-write "Utilise le skill imagegen (l'outil image_gen \
  intégré), jamais un dessin par code. Génère une PHOTOGRAPHIE réaliste … \
  Copie l'image ici sous le nom X.png, puis réponds seulement le chemin."
```

- **Le modèle compte** : seul celui qui expose l'outil `image_gen` produit
  une photo. Le 7 octobre 2026, `gpt-6.1-sol` (celui des photos de la
  nutrition) était REFUSÉ pour un compte ChatGPT, et `gpt-6-luna`,
  `gpt-5.6-terra`, `gpt-5.5` n'avaient pas l'outil — l'un d'eux a « dessiné »
  une image plate en code, inutilisable. Regarder l'image avant de s'en
  servir ; si aucun modèle ne la génère, le dire au propriétaire et lui
  demander de la produire dans ChatGPT.
- La photo finale part en **WebP** dans `apps/mobile/assets/` (Pillow, dans un
  venv du scratchpad), au plus petit poids qui reste net à la densité ×3.

## Règles générales (spécification produit — à respecter intégralement)

**Interdits :**

- Ne **jamais** créer une fonctionnalité sans comprendre son domaine.
- Ne **jamais** mettre toute la logique dans un seul fichier.
- Ne **jamais** créer de fichier géant.
- Ne **jamais** dupliquer une logique existante — chercher et réutiliser d'abord.
- Ne **jamais** coder en dur une valeur visuelle (couleur, espacement, rayon, ombre,
  durée d'animation) dans une page Flutter : le design system (`lib/design_system/`)
  est obligatoire.
- Ne **jamais** écrire `Icons.` dans un écran : la banque d'icônes ne se nomme que
  dans `lib/design_system/icons/app_icons.dart`, et les écrans appellent
  `AppIcons.<ce que ça VEUT DIRE>` (`AppIcons.restDay`, pas
  `Icons.bedtime_outlined`). `check_mobile_icons.sh` le vérifie, en local et en CI.
  Le nom manque ? On l'ajoute au design system — jamais on ne contourne.
- Ne **jamais** ouvrir une popup à la main (`SnackBar`, `showDialog`,
  `AlertDialog`, une `DialogRoute`…) : toute popup est la carte centrée au thème violet du design
  system. Un message passager passe par `AppNotices.of(context).show(…)`
  (capturé avant un `await`), une question par `showAppConfirm`, une saisie par
  `showAppPrompt`, toute autre forme par `showAppDialog` ; les menus et les
  formulaires restent des feuilles (`showAppSheet`). `check_mobile_popups.sh`
  le vérifie, en local et en CI.
- Ne **jamais** faire d'appel API directement depuis un widget Flutter — toujours via
  contrôleur → use case → repository.
- Ne **jamais** accéder à Prisma depuis un contrôleur NestJS — l'accès aux données
  passe par les services/repositories du module.
- Ne **jamais** mettre de logique métier dans les contrôleurs HTTP.
- Ne **jamais** commiter un secret dans le dépôt (les `.env.example` ne contiennent
  que des valeurs factices ; TruffleHog tourne en CI).
- **Configuration du serveur** (ADR 0017) : les réglages vivent, versionnés,
  dans `infrastructure/server/config/` (`commun.conf`, `<env>.conf`) ; le
  `.env` du serveur ne porte que des secrets. Un réglage se change par un
  commit, jamais en demandant d'éditer le `.env`.
- Ne **jamais** ignorer une erreur TypeScript ou Dart sans justification écrite.
- Ne **jamais** supprimer un test pour faire passer une fonctionnalité.
- Ne **jamais** inventer une dépendance si une solution standard existe déjà.
- Ne **jamais** ajouter une bibliothèque sans expliquer son utilité.
- Ne **jamais** créer de microservice sans nécessité réelle — l'API est un monolithe
  modulaire.

**Obligations :**

- Toujours privilégier la lisibilité et la maintenabilité.
- Toujours utiliser des types stricts (TS strict + `noUncheckedIndexedAccess` ;
  pas de `any` injustifié, pas de `dynamic` injustifié en Dart).
- Toujours traiter les erreurs (jamais de `catch` vide, jamais d'échec silencieux).
- Toujours valider les entrées (class-validator `whitelist` + `forbidNonWhitelisted`
  côté API ; Zod côté admin et config).
- Toujours écrire les migrations Prisma (jamais de dérive de schéma ; la CI détecte
  les migrations manquantes).
- Toujours mettre à jour la documentation impactée (`docs/`, README concernés).
- Toujours exécuter formatter + lint + analyse + tests après toute modification.

## Tailles de fichiers

Découper proprement (extraction de widgets, services, use cases, modules) dès qu'un
seuil est dépassé — jamais de contournement :

| Type de fichier | Limite |
| --------------- | ------ |
| Widget Flutter | < 250 lignes |
| Contrôleur Riverpod (`controllers/`) et providers dérivés (`providers/`) | < 250 lignes — même couche de présentation qu'un widget, donc même budget. Un seul Notifier par fichier ; les providers purement dérivés se rangent hors de `controllers/` |
| Service | < 300 lignes |
| Contrôleur HTTP (NestJS) | < 200 lignes |
| Use case | < 200 lignes |
| Repository (implémentation d'un contrat du domaine) | pas de plafond de fichier, sa longueur suit le nombre de méthodes du contrat ; en revanche **aucune méthode ne dépasse 40 lignes**, et toute logique dépassant la couture vit dans un collaborateur extrait |
| Modèle | ciblé sur une seule responsabilité |
| Module NestJS | un module par domaine métier |

**Pourquoi ces deux lignes** (arbitrage de septembre 2026, mesuré avant d'être écrit) :

- **Repository — borner la méthode, pas le fichier.** Un plafond de fichier classe
  ensemble des cas opposés : `community_repository_impl.dart` (287 lignes) est une
  façade Dio de 22 `@override` d'une dizaine de lignes sur un contrat de 93 ;
  `workout_template_repository_impl.dart` (378) délègue déjà à six collaborateurs
  extraits ; `workout_repository_impl.dart` (376) était le seul des trois
  réellement dense. Un seuil à 300 acquitterait le plus risqué des trois dès
  qu'il tomberait à 299 lignes, et condamnerait les deux autres sans rien
  améliorer. (Ces trois nombres périment ; la commande qui les rend est plus
  bas, avec celle des méthodes.)

  La règle a fini par payer, quatre fois : `addSet` (59) et `_closeWorkout` (45)
  sont partis dans `WorkoutSessionWriter`, qui sert désormais les deux chemins
  d'écriture d'une série ; `metabolismReport` (46) dans
  `data/mappers/metabolism_mappers.dart`, en fonctions pures ; et
  `watchHistory` (45), une fois sa jointure agrégée séparée de la lecture du
  flux. Aucune méthode de repository ne dépasse plus 40 lignes. Un plafond de
  FICHIER n'aurait rien suggéré de tel — il aurait même RÉCOMPENSÉ le
  contraire, puisque l'extraction ajoute des lignes au fichier.
- **Contrôleur Riverpod — 250, comme un widget.** Un Notifier est de la présentation,
  pas un service : il a le budget du widget. L'arbitrage tient à un écart mesuré entre
  deux comptes — celui du fichier et celui du CODE, hors imports, commentaires et
  lignes vides. Les contrôleurs les plus longs frôlent 250 lignes de fichier pour
  environ 150 de code : le seuil de 200 n'y serait franchi que par les commentaires,
  et l'appliquer reviendrait à taxer la documentation. La commande qui rend les deux
  comptes est plus bas, avec celles des méthodes et des Notifier ; elle fait foi.

  Cette ligne citait quatre fichiers avec leurs deux comptes. Les quatre nombres
  étaient faux au 22 septembre 2026, et l'un des fichiers — `dashboard_controllers`
  — avait été scindé puis supprimé : la règle nommait donc un fichier inexistant
  pour justifier un seuil, dans la section même qui dit que les écarts se comptent
  et ne se recopient pas. D'où la commande à la place des nombres.

**Les écarts se comptent, ils ne se recopient pas.** Une liste d'écarts écrite en
dur périme au premier commit, et une règle posée à côté d'une dette fausse vaut
moins qu'une règle sans dette annoncée. Ces trois commandes rendent l'état réel ;
elles font foi contre toute liste, celle-ci comprise.

```bash
# Méthodes de repository au-dessus de 40 lignes — de la signature (annotation
# exclue) à l'accolade fermante. La mise en forme est celle de `dart format`,
# donc les membres sont à deux espaces d'indentation : c'est ce que le compte
# d'accolades ci-dessous suit.
awk 'FNR==1{s=0;d=0} /^  @/{next} !s && /^  [A-Za-z_]/{s=FNR;d=0}
     s{ d += gsub(/\{/,"{") - gsub(/\}/,"}")
        if (d==0 && /;$/) s=0
        else if (d==0 && /\}$/) {
          if (FNR-s+1 > 40) printf "%4d  %s:%d\n", FNR-s+1, FILENAME, s
          s=0 } }' \
  apps/mobile/lib/features/*/data/repositories/*_repository_impl.dart

# Fichiers de `controllers/` qui ne portent pas EXACTEMENT un Notifier :
# `2` et plus violent « un seul par fichier », `0` désigne un fichier de
# providers dérivés à ranger dans `presentation/providers/`.
grep -cH 'extends [A-Za-z]*Notifier' \
  apps/mobile/lib/features/*/presentation/controllers/*.dart | grep -v ':1$'

# Contrôleurs, par taille : lignes de FICHIER, puis lignes de CODE (hors
# imports, commentaires et lignes vides). C'est l'écart entre les deux qui
# justifie le seuil de 250 ; aucun nombre n'est recopié plus haut.
for f in apps/mobile/lib/features/*/presentation/controllers/*.dart; do
  printf '%4d  %4d  %s\n' "$(wc -l < "$f")" \
    "$(grep -vcE '^\s*$|^\s*//|^\s*///' "$f")" "${f##*/}"
done | sort -rn | head
```

Ce qu'elles rendaient le 30 septembre 2026, pour donner l'ordre de grandeur —
**relancer plutôt que croire** : AUCUNE méthode de repository au-dessus de 40
lignes ; et **aucun** fichier de `controllers/` qui ne porte pas exactement un
Notifier. Les vingt-deux fichiers de providers qui y traînaient ont été rangés
dans `presentation/providers/` le 30 septembre (et l'état d'écran de
l'éditeur de modèle, qui n'est pas un provider, dans `utils/`), et
`check_mobile_file_sizes.sh` refuse désormais tout écart — en local et en CI.
Le plus long contrôleur, `auth_controller.dart`, fait 249 lignes de fichier
pour 139 de code — l'écart que le seuil de 250 reconnaît.

## Qualité exigée par fonctionnalité

Chaque fonctionnalité livrée comprend :

- **Tests** adaptés à sa nature : unitaires (logique), widget (UI Flutter),
  intégration, e2e (API — supertest ; le projet Jest `sans-infra` passe sans
  PostgreSQL ni Redis :
  `pnpm --filter @carlys/api test:e2e -- --selectProjects sans-infra`).
- **Gestion des états** : erreur, chargement, vide, hors-ligne (composants
  `AppErrorState`, `AppLoadingIndicator`, `AppEmptyState` côté mobile).
- **Accessibilité** : sémantique, contrastes, respect de la réduction d'animations
  système (`AppMotion` la gère déjà).
- **Logs utiles** : Pino structuré côté API, toujours corrélés au `requestId`.
- **Documentation** : Swagger (`/api/docs`, hors production) pour les endpoints,
  `docs/` et README pour l'architecture.

## Conventions spécifiques au dépôt

- **Enveloppes de réponse API** (définies dans `packages/api-contracts`) : succès
  `{ data, meta, requestId }`, erreur `{ error: { code, message, details, requestId } }`.
  Toute nouvelle route les respecte ; versioning URI `/api/v1`.
- **Tokens design** : `packages/design-tokens/src/tokens.json` est la **source de
  vérité** (primaire `#9B30FF`, accent `#FF7A45`, espacements, radius, typo, ombres,
  motion, breakpoints). Toute évolution s'y fait d'abord, puis se répercute dans le
  design system Flutter (`AppColors`, `AppTypography`, `AppSpacing`, `AppRadius`,
  `AppShadows`, `AppMotion`, `AppBreakpoints`) et côté admin.
- **Identifiants** : UUID générables hors ligne (package `uuid` côté mobile) — jamais
  d'identifiant dépendant du serveur pour des entités créées hors connexion.
- **Dates** : stockées et échangées en **UTC** ; l'affichage est localisé côté client.
- **Structure Flutter feature-first** : `lib/features/<feature>/{data,domain,presentation}` —
  règles détaillées dans `apps/mobile/lib/features/README.md`.
- **Structure NestJS** : modules par domaine sous `src/modules/`, pragmatiques
  (contrôleur mince → service → accès données) ; transversal dans `src/common/`,
  config validée par Zod dans `src/config/env.schema.ts` (le serveur refuse de
  démarrer si une variable essentielle manque).
- **Offline-first** (Étape 4) : file de synchronisation idempotente, Drift en local —
  voir `docs/synchronization/offline-first.md`.
- **Entitlements** (Étape 6) : décidés **côté serveur uniquement**, jamais côté client.
- **Pas de faux backend ni de données codées en dur** : les mocks n'existent que
  dans les tests, isolés et remplaçables.
- **Migrations en production** : `prisma migrate deploy` avant bascule du trafic,
  jamais au démarrage du conteneur.
- **Migrations publiées** : une migration publiée ne se renomme, ne se supprime
  ni ne se modifie ; on en écrit une nouvelle (garde
  `scripts/ci/migrations_publiees.sh` dans api-ci et `./scripts/check.sh` ;
  réécriture nécessaire, déclarée dans `REECRITES`, et serveur tombé :
  `docs/database/migrations.md`).
- Ne **jamais** déclarer une fonctionnalité terminée sans avoir réellement exécuté
  ses tests (et les avoir vus passer).

## Check-list de fin de tâche

1. Le code respecte les règles générales et les limites de taille ci-dessus.
2. Aucune valeur visuelle en dur, aucun secret, aucune dépendance injustifiée ajoutée.
3. Migrations Prisma écrites si le schéma a changé.
4. Tests écrits/adaptés et exécutés : `pnpm test` (+ `pnpm --filter @carlys/api test:e2e`
   si l'API est touchée), `flutter test` si le mobile est touché.
5. `./scripts/check.sh` passe (build, format, lint, typecheck, tests) ;
   `./scripts/check_mobile.sh` passe pour le mobile — il rejoue **toutes** les
   commandes de `mobile-ci.yml` dans le même ordre, `dart format
   --set-exit-if-changed` compris, que `flutter analyze && flutter test` ne
   couvre PAS. Il en fait parfois **plus** : des contrôles propres au dépôt que
   la CI n'a pas. C'est un surensemble, jamais un sous-ensemble — un vert ici
   vaut donc pour la CI, l'inverse n'est pas vrai. Ce qu'il contient
   exactement, son en-tête le dit ; ne pas le paraphraser ici.
6. Documentation mise à jour (`docs/`, README, Swagger le cas échéant).
7. États erreur/chargement/vide/hors-ligne couverts, accessibilité vérifiée,
   logs corrélés au `requestId`.
8. **Toute modification d'interface mobile part avec ses captures** :
   `apps/mobile/tool/screenshots/` (harnais `--update-goldens`), régénérées,
   **regardées une à une** avant le commit, puis montrées à l'utilisateur.
   Ce que la relecture juge : la densité (pas d'écran à moitié vide — poser
   du contenu plausible derrière une feuille), et l'identité Carlys (tokens
   du design system) — un écran gris de lignes nues n'est pas fini, même
   s'il fonctionne.
9. **Le violet est un ACCENT, pas un décor** (préférence propriétaire actée le
   18 septembre 2026, resserrée le 15 octobre 2026 : « trop de violet dans
   l'application »). Fonds et cartes sont en graphite neutre
   (`darkBackground`, `darkSurface`…) ; le violet ne peint que ce qui agit
   ou se mesure : bouton principal (`AppColors.cta`), choix sélectionné,
   onglet actif, jauges et graphiques, icônes, liens. Un texte descriptif
   s'écrit en gris (`darkTextSecondary`), jamais en lilas ; une pastille
   d'icône est une plaque (`surfaceIcon`), pas un aplat violet. Le dégradé
   de marque multicolore (`AppColors.signature`, violet → magenta → orange)
   est **réservé aux surfaces de marque et aux célébrations de
   franchissement existantes** (bienvenue, franchissement de titre, domaine
   bouclé) — jamais un en-tête ordinaire, jamais un écran de réglage. Le
   commentaire d'`app_colors.dart` le disait déjà : le relire avant de
   peindre.
10. **La CI GitHub se vérifie après CHAQUE poussée, jusqu'au bout**
    (préférence propriétaire actée le 3 octobre 2026). Le vert local ne
    suffit pas : suivre les workflows du commit poussé (`api-ci`,
    `admin-ci`, `mobile-ci`, `images-ci`, `images-publish`, `infra-ci`,
    `security-ci`…) jusqu'à leur fin. Un rouge se corrige à la cause racine
    puis se repousse — jamais une tâche close, ni un rapport rendu, sur une
    CI rouge ou encore en cours. `images-publish` rouge, c'est la recette
    qui ne reçoit plus rien.
