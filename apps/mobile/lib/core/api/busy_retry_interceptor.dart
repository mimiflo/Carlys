import 'dart:math' as math;

import 'package:dio/dio.dart';

import '../synchronization/sync_api.dart' show idempotencyKeyHeader;

/// Vrai pour un refus PASSAGER : un 503 sous `SERVICE_BUSY` (l'API ou Nginx
/// saturés, snippets/carlys-api-surcharge.conf) ou porteur de `Retry-After`.
/// Un 503 sans l'un ni l'autre est une décision de l'API (« paiement pas
/// encore ouvert ») ; un 504 dit que la requête a pu aboutir. Ni l'un ni
/// l'autre ne se rejoue.
bool estOccupe(Response<Object?>? response) {
  if (response?.statusCode != 503) return false;
  if (response!.headers.value('retry-after') != null) return true;
  final body = response.data;
  return body is Map<String, dynamic> &&
      body['error'] is Map<String, dynamic> &&
      (body['error'] as Map<String, dynamic>)['code'] == 'SERVICE_BUSY';
}

/// Rejoue une requête refusée par un serveur SATURÉ ([estOccupe]), après le
/// délai qu'il demande (`Retry-After`, 2 s à défaut) et un aléa d'au plus
/// une seconde : tous les téléphones refusés ensemble ne reviennent pas
/// ensemble, ce qui referait la même vague.
///
/// Seulement ce qui peut se rejouer sans rien doubler :
///  - les méthodes idempotentes (GET, HEAD, OPTIONS, PUT, DELETE) ;
///  - les envois de la file de synchronisation, qui portent leur clé
///    d'idempotence (`Idempotency-Key`, identifiants nés sur l'appareil).
/// Jamais `/auth/` : un rafraîchissement rejoué présenterait un jeton déjà
/// tourné, et la détection de réutilisation révoquerait toute la session.
///
/// Borné : [rejeuxMax] rejeux, et un `Retry-After` au-delà de
/// [attenteMax] n'est pas attendu — le refus remonte, l'écran le dit, et la
/// file de synchronisation réessaiera plus tard sans abandonner l'opération
/// (`SyncEngine`).
class BusyRetryInterceptor extends Interceptor {
  BusyRetryInterceptor({
    required Dio dio,
    Future<void> Function(Duration)? attendre,
    double Function()? alea,
  }) : _dio = dio,
       _attendre = attendre ?? Future<void>.delayed,
       _alea = alea ?? math.Random().nextDouble;

  static const rejeuxMax = 2;
  static const attenteMax = Duration(seconds: 30);
  static const _attenteParDefaut = Duration(seconds: 2);
  static const _rejeuxKey = 'carlys_rejeux_occupe';
  static const _methodesIdempotentes = {
    'GET',
    'HEAD',
    'OPTIONS',
    'PUT',
    'DELETE',
  };

  final Dio _dio;
  final Future<void> Function(Duration) _attendre;
  final double Function() _alea;

  @override
  Future<void> onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    final options = err.requestOptions;
    final rejeux = options.extra[_rejeuxKey] as int? ?? 0;
    final attente = _attenteDemandee(err.response);
    if (!estOccupe(err.response) ||
        !_rejouable(options) ||
        rejeux >= rejeuxMax ||
        attente > attenteMax) {
      handler.next(err);
      return;
    }
    await _attendre(attente + Duration(milliseconds: (_alea() * 1000).round()));
    try {
      options.extra[_rejeuxKey] = rejeux + 1;
      // Un corps multipart est un flux, lu par le premier envoi : il se
      // CLONE avant d'être rejoué (même règle que `AuthInterceptor`).
      final body = options.data;
      if (body is FormData) options.data = body.clone();
      handler.resolve(await _dio.fetch<Object?>(options));
    } on DioException catch (retryError) {
      handler.next(retryError);
    }
  }

  static bool _rejouable(RequestOptions options) =>
      !options.path.contains('/auth/') &&
      (_methodesIdempotentes.contains(options.method.toUpperCase()) ||
          options.headers.containsKey(idempotencyKeyHeader));

  /// `Retry-After` en secondes (la forme que Nginx et l'API emploient) ; une
  /// date HTTP ou une valeur illisible vaut le délai par défaut.
  static Duration _attenteDemandee(Response<Object?>? response) {
    final secondes = int.tryParse(
      response?.headers.value('retry-after')?.trim() ?? '',
    );
    return secondes == null || secondes < 0
        ? _attenteParDefaut
        : Duration(seconds: secondes);
  }
}
