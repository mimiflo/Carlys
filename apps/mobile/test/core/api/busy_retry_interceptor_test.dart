import 'dart:convert';

import 'package:carlys_mobile/core/api/busy_retry_interceptor.dart';
import 'package:carlys_mobile/core/api/dio_client.dart';
import 'package:carlys_mobile/core/api/service_busy.dart';
import 'package:carlys_mobile/core/auth/token_refresher.dart';
import 'package:carlys_mobile/core/auth/token_storage.dart';
import 'package:carlys_mobile/core/synchronization/sync_api.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/fake_secure_storage.dart';

/// Un JWT lisible (non signé) du compte [sub], valable un quart d'heure.
String jwt(String sub, {int version = 0}) {
  String part(Map<String, Object> json) =>
      base64Url.encode(utf8.encode(jsonEncode(json))).replaceAll('=', '');
  final now = DateTime.now().millisecondsSinceEpoch ~/ 1000;
  return '${part({'alg': 'none'})}.'
      '${part({'sub': sub, 'iat': now, 'exp': now + 900, 'v': version})}.sig';
}

/// Un serveur qui répond, dans l'ordre, [responses] (la dernière se
/// répète), et note chaque requête reçue avec le jeton qu'elle portait.
class _Server implements HttpClientAdapter {
  _Server(this.responses);

  final List<ResponseBody Function()> responses;
  final List<String> received = [];
  final List<String?> bearers = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<List<int>>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    received.add('${options.method} ${options.path}');
    bearers.add(
      (options.headers['Authorization'] as String?)?.replaceFirst(
        'Bearer ',
        '',
      ),
    );
    final i = received.length - 1;
    return responses[i < responses.length ? i : responses.length - 1]();
  }

  @override
  void close({bool force = false}) {}
}

ResponseBody _json(int status, Object body, {Map<String, String>? headers}) =>
    ResponseBody.fromString(
      jsonEncode(body),
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
        for (final MapEntry(:key, :value) in (headers ?? {}).entries)
          key: [value],
      },
    );

/// Le 503 que pose Nginx quand l'API est saturée.
ResponseBody busy() => _json(
  503,
  {
    'error': {
      'code': 'SERVICE_BUSY',
      'message': 'Le service est très sollicité : réessaie dans un instant.',
      'details': <Object>[],
      'requestId': '0123456789abcdef0123456789abcdef',
    },
  },
  headers: {'retry-after': '2'},
);

ResponseBody ok() => _json(200, {'data': 'ok'});

void main() {
  late List<Duration> waits;
  late TokenStorage storage;

  /// Le client de l'appli, avec ses intercepteurs dans l'ordre de
  /// `dioProvider` ; le temps est simulé, et [duringWait] s'exécute pendant
  /// l'attente du rejeu (un jeton qui tourne, un compte qui change).
  Future<Dio> mount(
    _Server server, {
    String token = '',
    Future<void> Function()? duringWait,
  }) async {
    waits = [];
    storage = TokenStorage(FakeSecureStorage());
    await storage.save(
      StoredTokens(
        accessToken: token.isEmpty ? jwt('u1') : token,
        refreshToken: 'r',
      ),
    );
    final dio = Dio(BaseOptions(baseUrl: 'https://api.carlys.test/api/v1'))
      ..httpClientAdapter = server;
    final bare = Dio(BaseOptions(baseUrl: 'https://api.carlys.test/api/v1'))
      ..httpClientAdapter = server;
    dio.interceptors
      ..add(
        AuthInterceptor(
          storage: storage,
          refresher: TokenRefresher(bareDio: bare, storage: storage),
          dio: dio,
        ),
      )
      ..add(
        BusyRetryInterceptor(
          dio: dio,
          storage: storage,
          wait: (duration) async {
            waits.add(duration);
            await duringWait?.call();
          },
          random: () => 0.5,
        ),
      );
    return dio;
  }

  test('une lecture refusée « très sollicité » se rejoue après Retry-After, '
      'plus un délai aléatoire', () async {
    final server = _Server([busy, ok]);
    final response = await (await mount(server)).get<Object?>('/users/me');

    expect(response.statusCode, 200);
    expect(server.received, ['GET /users/me', 'GET /users/me']);
    // 2 s de Retry-After, et la moitié d'une seconde d'aléa : les clients
    // refusés ensemble ne reviennent pas ensemble.
    expect(waits, [const Duration(milliseconds: 2500)]);
  });

  test('jeton tourné pendant l’attente : le rejeu porte le NOUVEAU', () async {
    final server = _Server([busy, ok]);
    final rotated = jwt('u1', version: 1);
    final dio = await mount(
      server,
      duringWait: () =>
          storage.save(StoredTokens(accessToken: rotated, refreshToken: 'r2')),
    );

    await dio.get<Object?>('/users/me');

    expect(server.bearers.last, rotated);
  });

  test('changement de compte pendant l’attente : pas de rejeu', () async {
    // La requête du compte précédent ne repart jamais sous le jeton du
    // suivant : ses données atterriraient chez lui.
    final server = _Server([busy, ok]);
    final dio = await mount(
      server,
      duringWait: () => storage.save(
        StoredTokens(accessToken: jwt('u2'), refreshToken: 'r2'),
      ),
    );

    await expectLater(
      dio.get<Object?>('/users/me'),
      throwsA(isA<DioException>()),
    );
    expect(server.received, hasLength(1));
  });

  test(
    'un envoi de la file de synchronisation (clé d’idempotence) se rejoue',
    () async {
      final server = _Server([busy, ok]);
      await (await mount(server)).post<Object?>(
        '/workout-sessions',
        data: {'id': 's1'},
        options: Options(headers: {idempotencyKeyHeader: 'k1'}),
      );
      expect(server.received, hasLength(2));
    },
  );

  test('un POST ordinaire ne se rejoue JAMAIS', () async {
    final server = _Server([busy, ok]);
    await expectLater(
      (await mount(server)).post<Object?>('/nutrition/meals', data: {'n': 1}),
      throwsA(isA<DioException>()),
    );
    expect(server.received, hasLength(1));
  });

  test('une connexion ne se rejoue jamais, même avec une clé', () async {
    final server = _Server([busy, ok]);
    await expectLater(
      (await mount(server)).post<Object?>(
        '/auth/login',
        data: {'email': 'a@b.c'},
        options: Options(headers: {idempotencyKeyHeader: 'k'}),
      ),
      throwsA(isA<DioException>()),
    );
    expect(server.received, hasLength(1));
  });

  test('un 504 ne se rejoue pas : la requête a pu aboutir', () async {
    final server = _Server([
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
      (await mount(server)).get<Object?>('/users/me'),
      throwsA(isA<DioException>()),
    );
    expect(server.received, hasLength(1));
  });

  test('un 503 sans SERVICE_BUSY ni Retry-After (une décision de l’API) ne '
      'se rejoue pas', () async {
    final server = _Server([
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
      (await mount(server)).get<Object?>('/subscriptions/checkout'),
      throwsA(isA<DioException>()),
    );
    expect(server.received, hasLength(1));
  });

  test('les essais sont bornés : deux rejeux, puis le refus remonte', () async {
    final server = _Server([busy]);
    await expectLater(
      (await mount(server)).get<Object?>('/users/me'),
      throwsA(
        isA<DioException>().having(
          (e) => e.response?.statusCode,
          'statut',
          503,
        ),
      ),
    );
    expect(server.received, hasLength(1 + BusyRetryInterceptor.maxRetries));
  });

  for (final retryAfter in ['120', '9300000000000']) {
    test('Retry-After $retryAfter : trop long, pas de rejeu ni d’attente '
        'négative', () async {
      final server = _Server([
        () => _json(503, {'error': 'x'}, headers: {'retry-after': retryAfter}),
        ok,
      ]);
      await expectLater(
        (await mount(server)).get<Object?>('/users/me'),
        throwsA(isA<DioException>()),
      );
      expect(server.received, hasLength(1));
      expect(waits, isEmpty);
    });
  }

  test('reconnaît le refus passager depuis la réponse seule', () {
    final options = RequestOptions(path: '/x');
    expect(
      isServiceBusy(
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
      isServiceBusy(
        Response<Object?>(requestOptions: options, statusCode: 503),
      ),
      isFalse,
    );
    expect(isServiceBusy(null), isFalse);
  });
}
