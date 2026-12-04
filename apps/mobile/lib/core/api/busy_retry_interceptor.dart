import 'dart:math' as math;

import 'package:dio/dio.dart';

import '../auth/jwt.dart';
import '../auth/token_storage.dart';
import '../synchronization/sync_api.dart' show idempotencyKeyHeader;
import 'dio_client.dart' show AuthInterceptor;
import 'service_busy.dart';

/// Rejoue une requête SANS EFFET DOUBLE (lecture idempotente, ou envoi de la
/// file de synchronisation) refusée par un serveur saturé ([isServiceBusy]),
/// après le délai qu'il demande (`Retry-After`, 2 s à défaut) et un aléa
/// d'au plus une seconde : tous les téléphones refusés ensemble ne
/// reviennent pas ensemble, ce qui referait la même vague.
///
/// Seulement ce qui peut se rejouer sans rien doubler :
///  - les méthodes idempotentes (GET, HEAD, OPTIONS, PUT, DELETE) ;
///  - les envois de la file de synchronisation, qui portent leur clé
///    d'idempotence (`Idempotency-Key`, identifiants nés sur l'appareil).
/// Jamais `/auth/` : une connexion se rejoue à la main, par la personne, et
/// un rafraîchissement rejoué présenterait un jeton déjà tourné — la
/// détection de réutilisation révoquerait toute la session. Une connexion
/// refusée remonte donc telle quelle, et l'écran le dit.
///
/// Jamais sous un AUTRE compte : si le trousseau a changé de compte pendant
/// l'attente, la requête est abandonnée (`belongToDifferentAccounts`). Un
/// jeton simplement tourné, lui, est repris : le rejeu repasse par
/// [AuthInterceptor], qui pose le jeton courant.
///
/// Borné : [maxRetries] rejeux, et un `Retry-After` au-delà de [maxWait]
/// n'est pas attendu — le refus remonte, et la file de synchronisation
/// réessaiera plus tard sans abandonner l'opération (`SyncEngine`).
class BusyRetryInterceptor extends Interceptor {
  BusyRetryInterceptor({
    required this._dio,
    required this._storage,
    Future<void> Function(Duration)? wait,
    double Function()? random,
  }) : _wait = wait ?? Future<void>.delayed,
       _random = random ?? math.Random().nextDouble;

  static const maxRetries = 2;
  static const maxWait = Duration(seconds: 30);
  static const _defaultWait = Duration(seconds: 2);
  static const _retriesKey = 'carlys_busy_retries';
  static const _idempotentMethods = {'GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'};

  final Dio _dio;
  final TokenStorage _storage;
  final Future<void> Function(Duration) _wait;
  final double Function() _random;

  @override
  Future<void> onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    final options = err.requestOptions;
    final retries = options.extra[_retriesKey] as int? ?? 0;
    final requested = _requestedWait(err.response);
    if (!isServiceBusy(err.response) ||
        !_replayable(options) ||
        retries >= maxRetries ||
        requested == null) {
      handler.next(err);
      return;
    }
    await _wait(requested + Duration(milliseconds: (_random() * 1000).round()));
    final current = await _storage.readAccessToken();
    if (belongToDifferentAccounts(bearerOf(options.headers), current)) {
      handler.next(err);
      return;
    }
    try {
      options.extra[_retriesKey] = retries + 1;
      // Le renouvellement d'avance a pu échouer pour l'envoi d'origine : le
      // rejeu, plus tard, a droit à son propre essai.
      options.extra.remove(AuthInterceptor.preemptFailedKey);
      // Un corps multipart est un flux, lu par le premier envoi : il se
      // CLONE avant d'être rejoué (même règle que `AuthInterceptor`).
      final body = options.data;
      if (body is FormData) options.data = body.clone();
      handler.resolve(await _dio.fetch<Object?>(options));
    } on DioException catch (retryError) {
      handler.next(retryError);
    }
  }

  static bool _replayable(RequestOptions options) =>
      !options.path.contains('/auth/') &&
      (_idempotentMethods.contains(options.method.toUpperCase()) ||
          options.headers.containsKey(idempotencyKeyHeader));

  /// `Retry-After` en secondes (la forme que Nginx et l'API emploient) ;
  /// une date HTTP ou une valeur illisible vaut le délai par défaut. `null`
  /// au-delà de [maxWait] : la valeur est BORNÉE avant de construire la
  /// durée — `Duration(seconds: 9300000000000)` déborde en négatif.
  static Duration? _requestedWait(Response<Object?>? response) {
    final seconds = int.tryParse(
      response?.headers.value('retry-after')?.trim() ?? '',
    );
    if (seconds == null || seconds < 0) return _defaultWait;
    return seconds > maxWait.inSeconds ? null : Duration(seconds: seconds);
  }
}
