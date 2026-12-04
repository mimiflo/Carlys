import 'dart:convert';

import 'package:carlys_mobile/core/api/busy_retry_interceptor.dart';
import 'package:carlys_mobile/core/synchronization/sync_api.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

/// Un serveur qui répond, dans l'ordre, les statuts de [reponses] (le
/// dernier se répète), et note chaque requête reçue.
class _Serveur implements HttpClientAdapter {
  _Serveur(this.reponses);

  final List<ResponseBody Function()> reponses;
  final List<String> recues = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<List<int>>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    recues.add('${options.method} ${options.path}');
    final i = recues.length - 1;
    return reponses[i < reponses.length ? i : reponses.length - 1]();
  }

  @override
  void close({bool force = false}) {}
}

ResponseBody _json(int status, Object body, {Map<String, String>? entetes}) =>
    ResponseBody.fromString(
      jsonEncode(body),
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
        for (final MapEntry(:key, :value) in (entetes ?? {}).entries)
          key: [value],
      },
    );

/// Le 503 que pose Nginx quand l'API est saturée.
ResponseBody occupe() => _json(
  503,
  {
    'error': {
      'code': 'SERVICE_BUSY',
      'message': 'Le service est très sollicité : réessaie dans un instant.',
      'details': <Object>[],
      'requestId': '0123456789abcdef0123456789abcdef',
    },
  },
  entetes: {'retry-after': '2'},
);

ResponseBody ok() => _json(200, {'data': 'ok'});

void main() {
  late List<Duration> attentes;

  /// Le client de l'appli, réduit à l'intercepteur ; le temps est simulé.
  Dio monte(_Serveur serveur) {
    attentes = [];
    final dio = Dio(BaseOptions(baseUrl: 'https://api.carlys.test/api/v1'))
      ..httpClientAdapter = serveur;
    dio.interceptors.add(
      BusyRetryInterceptor(
        dio: dio,
        attendre: (duree) async => attentes.add(duree),
        alea: () => 0.5,
      ),
    );
    return dio;
  }

  test('une lecture refusée « très sollicité » se rejoue après Retry-After, '
      'plus un délai aléatoire', () async {
    final serveur = _Serveur([occupe, ok]);
    final reponse = await monte(serveur).get<Object?>('/users/me');

    expect(reponse.statusCode, 200);
    expect(serveur.recues, ['GET /users/me', 'GET /users/me']);
    // 2 s de Retry-After, et la moitié d'une seconde d'aléa : les clients
    // refusés ensemble ne reviennent pas ensemble.
    expect(attentes, [const Duration(milliseconds: 2500)]);
  });

  test(
    'un envoi de la file de synchronisation (clé d’idempotence) se rejoue',
    () async {
      final serveur = _Serveur([occupe, ok]);
      await monte(serveur).post<Object?>(
        '/workout-sessions',
        data: {'id': 's1'},
        options: Options(headers: {idempotencyKeyHeader: 'k1'}),
      );
      expect(serveur.recues, hasLength(2));
    },
  );

  test('un POST ordinaire ne se rejoue JAMAIS', () async {
    final serveur = _Serveur([occupe, ok]);
    await expectLater(
      monte(serveur).post<Object?>('/nutrition/meals', data: {'nom': 'x'}),
      throwsA(isA<DioException>()),
    );
    expect(serveur.recues, hasLength(1));
  });

  test('le rafraîchissement de session ne se rejoue jamais (détection de '
      'réutilisation)', () async {
    final serveur = _Serveur([occupe, ok]);
    await expectLater(
      monte(serveur).post<Object?>(
        '/auth/refresh',
        data: {'refreshToken': 'r'},
        options: Options(headers: {idempotencyKeyHeader: 'k'}),
      ),
      throwsA(isA<DioException>()),
    );
    expect(serveur.recues, hasLength(1));
  });

  test('un 504 ne se rejoue pas : la requête a pu aboutir', () async {
    final serveur = _Serveur([
      () => _json(504, {
        'error': {
          'code': 'GATEWAY_TIMEOUT',
          'message': 'trop lent',
          'details': <Object>[],
          'requestId': 'r',
        },
      }),
      ok,
    ]);
    await expectLater(
      monte(serveur).get<Object?>('/users/me'),
      throwsA(isA<DioException>()),
    );
    expect(serveur.recues, hasLength(1));
  });

  test('un 503 sans SERVICE_BUSY ni Retry-After (une décision de l’API) ne '
      'se rejoue pas', () async {
    final serveur = _Serveur([
      () => _json(503, {
        'error': {
          'code': 'SERVICE_UNAVAILABLE',
          'message': 'Le paiement n’est pas configuré.',
          'details': <Object>[],
          'requestId': 'r',
        },
      }),
      ok,
    ]);
    await expectLater(
      monte(serveur).get<Object?>('/subscriptions/checkout'),
      throwsA(isA<DioException>()),
    );
    expect(serveur.recues, hasLength(1));
  });

  test('les essais sont bornés : deux rejeux, puis le refus remonte', () async {
    final serveur = _Serveur([occupe]);
    await expectLater(
      monte(serveur).get<Object?>('/users/me'),
      throwsA(
        isA<DioException>().having(
          (e) => e.response?.statusCode,
          'statut',
          503,
        ),
      ),
    );
    expect(serveur.recues, hasLength(1 + BusyRetryInterceptor.rejeuxMax));
  });

  test(
    'un Retry-After trop long n’immobilise pas l’appli : pas de rejeu',
    () async {
      final serveur = _Serveur([
        () => _json(503, {'error': 'x'}, entetes: {'retry-after': '120'}),
        ok,
      ]);
      await expectLater(
        monte(serveur).get<Object?>('/users/me'),
        throwsA(isA<DioException>()),
      );
      expect(serveur.recues, hasLength(1));
    },
  );

  test('reconnaît le refus passager depuis la réponse seule', () {
    final options = RequestOptions(path: '/x');
    expect(
      estOccupe(
        Response<Object?>(
          requestOptions: options,
          statusCode: 503,
          data: {
            'error': {'code': 'SERVICE_BUSY'},
          },
        ),
      ),
      isTrue,
    );
    expect(
      estOccupe(Response<Object?>(requestOptions: options, statusCode: 503)),
      isFalse,
    );
    expect(estOccupe(null), isFalse);
  });
}
