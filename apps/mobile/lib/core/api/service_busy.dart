import 'package:dio/dio.dart';

/// Vrai pour un refus PASSAGER : un 503 sous `SERVICE_BUSY` (l'API ou Nginx
/// saturés, `snippets/carlys-api-surcharge.conf`) ou porteur de
/// `Retry-After`. C'est le seul prédicat « occupé » de l'appli : le
/// convertisseur d'erreurs en tire `AppException.serviceBusy`, le rejeu
/// (`BusyRetryInterceptor`) et la file de synchronisation (`SyncEngine`) le
/// lisent sur la réponse.
///
/// Un 503 sans l'un ni l'autre est une décision de l'API (« paiement pas
/// encore ouvert ») ; un 504 dit que la requête a pu aboutir. Ni l'un ni
/// l'autre n'est « occupé ».
bool isServiceBusy(Response<Object?>? response) {
  if (response?.statusCode != 503) return false;
  if (response!.headers.value('retry-after') != null) return true;
  final body = response.data;
  if (body is! Map) return false;
  final error = body['error'];
  return error is Map && error['code'] == 'SERVICE_BUSY';
}
