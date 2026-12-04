import 'package:drift/drift.dart';

import '../database/app_database.dart';
import '../logging/app_logger.dart';
import 'sync_entity_marker.dart';

/// Transitions d'état d'une opération de la file, et leur reflet sur
/// l'entité locale — chacune dans une transaction, pour qu'une coupure ne
/// laisse jamais la file et l'entité en désaccord.
///
/// États : `pending` (à envoyer), `failed` (refus définitif), `exhausted`
/// (trop d'erreurs serveur, rejouée à l'ouverture suivante), `conflict`
/// (clôture refusée, décision utilisateur). Une opération réussie est
/// supprimée : l'état `synced` vit sur l'entité.
class SyncOperationStates {
  SyncOperationStates({required AppDatabase database, required this._now})
    : _db = database,
      _marker = SyncEntityMarker(database);

  static const _logger = AppLogger('SyncEngine');

  final AppDatabase _db;
  final SyncEntityMarker _marker;
  final DateTime Function() _now;

  /// L'opération est acquittée : supprimée, et l'entité passe `synced`
  /// SEULEMENT s'il ne lui reste aucune autre opération, quel qu'en soit
  /// l'état.
  ///
  /// Sans cette garde, deux défauts. Une clôture refusée (`failed`) ne
  /// retient pas sa voie : l'effort perçu donné ensuite partait, et son
  /// succès marquait la séance `synced` — la carte « Réessayer »
  /// disparaissait, et le rapatriement réécrivait la séance EN COURS, la
  /// clôture perdue. Et un envoi en vol acquitté après qu'une saisie plus
  /// récente l'a remplacé marquait `synced` ce qui ne l'était pas encore.
  /// L'entité garde alors son état ; c'est la dernière opération qui le
  /// tranche. Le plan, lui, suit toujours son transporteur.
  Future<void> succeeded(SyncOperation operation) async {
    await _db.transaction(() async {
      await _delete(operation);
      final others =
          await (_db.select(_db.syncOperations)
                ..where(
                  (op) =>
                      op.entityType.equals(operation.entityType) &
                      op.entityId.equals(operation.entityId),
                )
                ..limit(1))
              .get();
      await _marker.mark(operation, 'synced', entity: others.isEmpty);
    });
  }

  /// Échec transitoire NON serveur (réseau, 401 à renouveler, 429, version
  /// serveur illisible) : nouvel essai après le backoff.
  ///
  /// Le compteur d'erreurs serveur repart à zéro, et c'est ce qui rend le
  /// mot « d'affilée » vrai : sans cela il cumulait sur toute la vie de
  /// l'opération, et une opération de longue vie croisant un 5xx isolé
  /// toutes les quelques semaines finissait mise de côté sans qu'aucune
  /// panne durable ne l'ait jamais justifié.
  ///
  /// Sauf [resetServerErrors] faux : un serveur SATURÉ (503 `SERVICE_BUSY`)
  /// n'est ni une panne ni une réussite, il ne change pas le compte.
  Future<void> retryLater(
    SyncOperation operation, {
    bool resetServerErrors = true,
  }) async {
    await _write(
      operation,
      SyncOperationsCompanion(
        attemptCount: Value(operation.attemptCount + 1),
        lastAttemptAt: Value(_now()),
        serverErrorCount: resetServerErrors
            ? const Value(0)
            : const Value.absent(),
      ),
    );
  }

  /// Compte la réponse 5xx ; rend `true` si l'opération vient d'être mise de
  /// côté (plafond [serverAttemptsMax] atteint), `false` si elle attend
  /// simplement son backoff.
  Future<bool> serverError(
    SyncOperation operation,
    int statusCode, {
    required int serverAttemptsMax,
  }) async {
    final serverErrors = operation.serverErrorCount + 1;
    final exhausted = serverErrors >= serverAttemptsMax;
    if (exhausted) {
      _logger.warning(
        'Opération ${operation.operationType} mise de côté après '
        '$serverErrors réponses HTTP $statusCode : elle repartira à la '
        'prochaine ouverture',
      );
    }
    await _db.transaction(() async {
      await _write(
        operation,
        SyncOperationsCompanion(
          attemptCount: Value(operation.attemptCount + 1),
          lastAttemptAt: Value(_now()),
          serverErrorCount: Value(serverErrors),
          status: Value(exhausted ? 'exhausted' : 'pending'),
          error: Value(exhausted ? 'HTTP $statusCode' : null),
        ),
      );
      if (exhausted) {
        await _marker.mark(operation, 'failed');
      }
    });
    return exhausted;
  }

  Future<void> rejected(SyncOperation operation, String error) async {
    _logger.warning('Opération rejetée par le serveur : $error');
    await _db.transaction(() async {
      await _write(
        operation,
        SyncOperationsCompanion(
          status: const Value('failed'),
          error: Value(error),
        ),
      );
      await _marker.mark(operation, 'failed');
    });
  }

  /// La clôture est refusée parce que le serveur a clôturé autrement : la
  /// séance passe en conflit à l'écran, l'opération attend la décision.
  Future<void> conflict(SyncOperation operation) async {
    _logger.info(
      'Séance ${operation.entityId} clôturée autrement sur le serveur : '
      'arbitrage demandé',
    );
    await _db.transaction(() async {
      await _write(
        operation,
        const SyncOperationsCompanion(
          status: Value('conflict'),
          error: Value('HTTP 409'),
        ),
      );
      await _marker.mark(operation, 'conflict');
    });
  }

  /// Opération écrite sous un autre compte que celui connecté : supprimée,
  /// jamais envoyée. L'entité locale, si elle existe encore, n'est pas
  /// touchée — la purge à la frontière de compte s'en charge.
  Future<void> purgeForeign(SyncOperation operation) async {
    _logger.warning(
      'Opération ${operation.operationType} ${operation.id} écrite sous un '
      'autre compte : supprimée sans envoi',
    );
    await _delete(operation);
  }

  /// Redonne leur chance aux opérations mises de côté : compteurs à zéro,
  /// et l'entité redevient « en attente » à l'écran.
  ///
  /// Appelée À CHAQUE OUVERTURE par `SyncLifecycle` : elle ne touche donc que
  /// les opérations `exhausted`, mises de côté après trop d'erreurs SERVEUR.
  /// Un refus définitif (`failed`) n'a rien à faire ici — il se rejouerait à
  /// l'infini, une fois par lancement.
  Future<void> retryExhausted() => _revive(const ['exhausted']);

  /// Rejeu demandé EXPLICITEMENT par la personne, depuis la carte d'une
  /// séance en échec.
  ///
  /// Couvre aussi les refus définitifs (`failed`), et c'est tout l'objet de
  /// cette méthode : à l'écran, `exhausted` et `failed` marquent l'entité de
  /// la même façon, donc la même carte s'affiche dans les deux cas. Le bouton
  /// ne ranimait que les premiers — sur un refus définitif, appuyer ne
  /// faisait RIEN, en silence, sous un texte qui promettait le contraire.
  ///
  /// Le rejeu automatique, lui, continue d'ignorer `failed` : c'est un geste
  /// délibéré qui le ranime, jamais une boucle. Si le serveur refuse encore,
  /// l'opération retombe en `failed` et la carte montre la raison — ce qui
  /// vaut infiniment mieux qu'un bouton muet.
  Future<void> retryRejected() => _revive(const ['exhausted', 'failed']);

  Future<void> _revive(List<String> statuses) async {
    final stuck = await (_db.select(
      _db.syncOperations,
    )..where((op) => op.status.isIn(statuses))).get();
    if (stuck.isEmpty) {
      return;
    }
    _logger.info('${stuck.length} opération(s) mise(s) de côté rejouée(s)');
    await _db.transaction(() async {
      for (final operation in stuck) {
        await _write(
          operation,
          const SyncOperationsCompanion(
            status: Value('pending'),
            error: Value(null),
            attemptCount: Value(0),
            serverErrorCount: Value(0),
            lastAttemptAt: Value(null),
          ),
        );
        await _marker.mark(operation, 'pending');
      }
    });
  }

  Future<void> _write(SyncOperation operation, SyncOperationsCompanion values) {
    return (_db.update(
      _db.syncOperations,
    )..where((op) => op.id.equals(operation.id))).write(values);
  }

  Future<void> _delete(SyncOperation operation) {
    return (_db.delete(
      _db.syncOperations,
    )..where((op) => op.id.equals(operation.id))).go();
  }
}
