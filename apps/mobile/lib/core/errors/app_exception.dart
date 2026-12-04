/// Hiérarchie d'erreurs applicatives.
///
/// Le domaine et la présentation manipulent ces types — jamais les exceptions
/// brutes de Dio, Drift ou de la plateforme, qui sont converties au niveau
/// des repositories.
sealed class AppException implements Exception {
  const AppException(
    this.message, {
    this.cause,
    this.stackTrace,
    this.statusCode,
    this.requestId,
    this.transport,
    this.transportDetail,
    this.fromApi = false,
    this.serviceBusy = false,
  });

  /// Message technique, destiné aux logs — la présentation choisit le texte
  /// utilisateur localisé.
  final String message;
  final Object? cause;
  final StackTrace? stackTrace;

  /// Statut HTTP de la réponse d'erreur, quand le serveur en a rendu une.
  ///
  /// Posé par `mapDioException` sur TOUTE la hiérarchie, pas seulement sur
  /// [ServerException] : un 401 et un 403 se diagnostiquent aussi, même
  /// quand le texte affiché n'en dépend pas.
  final int? statusCode;

  /// Identifiant de la requête côté serveur : celui de l'enveloppe d'erreur,
  /// à défaut celui de l'en-tête `x-request-id` (y compris d'une réponse 2xx
  /// illisible, [MalformedResponseException]). C'est lui qui retrouve LA
  /// ligne de journal du serveur. Jamais un secret : le serveur le renvoie
  /// à n'importe quel appelant.
  final String? requestId;

  /// Comment la requête a échoué SANS réponse HTTP (délai, connexion,
  /// certificat). `null` dès que le serveur a répondu.
  final TransportFailure? transport;

  /// Pour [TransportFailure.cut] : ce qui a rompu la connexion, en quelques
  /// mot, sans rien de personnel : `reset`, `abandon`, `tube`, `delai`,
  /// `corps`, `lecture`, `ecriture`… (voir `_cutDetail`).
  final String? transportDetail;

  /// La réponse d'erreur portait l'ENVELOPPE du contrat Carlys : [message]
  /// est alors une phrase écrite pour la personne. Faux pour la page
  /// d'erreur d'un intermédiaire (portail captif, proxy d'entreprise) : son
  /// texte ne s'affiche pas.
  ///
  /// Vrai, en revanche, ne veut pas toujours dire que l'API a DÉCIDÉ : Nginx
  /// met ses propres refus à l'enveloppe (snippets/carlys-api-surcharge.conf)
  /// — 503 `SERVICE_BUSY` quand l'API est saturée ou arrêtée, 504
  /// `GATEWAY_TIMEOUT` quand elle répond trop tard. Un 503 [serviceBusy] ne
  /// veut donc pas dire « pas encore activé » : il demande de réessayer.
  final bool fromApi;

  /// Serveur debout mais saturé : un refus PASSAGER, jamais une décision sur
  /// la demande elle-même. Posé par `mapDioException` avec le seul prédicat
  /// « occupé » de l'appli (`isServiceBusy`, lib/core/api/service_busy.dart).
  final bool serviceBusy;

  /// Code de l'enveloppe d'erreur de l'API (`SERVICE_BUSY`,
  /// `IDENTIFIER_CONFLICT`…), quand la réponse en portait une : il distingue
  /// ce que le statut seul confond. Seules [ServerException] et
  /// [ValidationException] en ont un.
  String? get code => null;

  @override
  String toString() => '$runtimeType: $message';
}

/// Pourquoi une requête n'a obtenu AUCUNE réponse. Sert au diagnostic : le
/// type d'exception, lui, continue de dire « hors ligne » ou « inattendu ».
enum TransportFailure {
  /// Délai dépassé (connexion, envoi, réception).
  timeout,

  /// Connexion refusée ou coupée, adresse introuvable.
  connection,

  /// Certificat refusé, ou poignée de main TLS en échec.
  certificate,

  /// Connexion ÉTABLIE (TCP et TLS réussis), puis rompue avant la fin de la
  /// réponse : remise à zéro par un intermédiaire, connexion abandonnée par
  /// le téléphone, réponse coupée en route. Le détail est dans
  /// [AppException.transportDetail].
  cut,

  /// Requête annulée, ou échec que Dio ne classe pas.
  other,
}

/// Impossible de joindre le serveur (hors ligne, DNS, timeout réseau).
final class NetworkException extends AppException {
  const NetworkException(
    super.message, {
    super.cause,
    super.stackTrace,
    super.transport,
    super.transportDetail,
  });
}

/// Le serveur a répondu avec une erreur (5xx, 404, 429…).
final class ServerException extends AppException {
  const ServerException(
    super.message, {
    this.code,
    super.statusCode,
    super.requestId,
    super.fromApi,
    super.serviceBusy,
    super.cause,
    super.stackTrace,
  });

  /// Distingue un 503 « très sollicité, réessaie » d'un 503 « en panne ».
  @override
  final String? code;
}

/// Le serveur a répondu SANS erreur, mais sa réponse ne se lit pas : corps
/// qui n'est pas un objet JSON (page HTML d'un portail, liste, JSON
/// tronqué), enveloppe manquante, champ absent ou d'un autre type. Un défaut
/// de CONTRAT entre l'application et ce qui a répondu, pas une panne — ni
/// du réseau, ni du serveur.
///
/// [requestId] n'est posé que si la réponse portait l'en-tête de l'API :
/// avec lui, c'est bien l'API Carlys qui a répondu ; sans lui, c'est
/// souvent autre chose (portail captif, adresse d'API qui pointe ailleurs).
final class MalformedResponseException extends AppException {
  const MalformedResponseException(
    super.message, {
    super.requestId,
    super.cause,
    super.stackTrace,
  });
}

/// Données locales invalides ou base locale inaccessible — y compris le
/// trousseau qui refuse d'enregistrer les jetons d'une session.
final class StorageException extends AppException {
  const StorageException(super.message, {super.cause, super.stackTrace});
}

/// L'appareil n'a pas pu être rendu au compte qui arrive : la purge des
/// données du compte précédent, ou l'écriture du nouveau propriétaire, a
/// échoué (`LocalAccountSwitch.claimDevice`). La session n'est PAS ouverte :
/// l'ouvrir quand même, ce serait montrer à ce compte les données d'un autre.
final class AccountClaimException extends AppException {
  const AccountClaimException(super.message, {super.cause, super.stackTrace});
}

/// Session expirée ou identifiants invalides.
final class UnauthorizedException extends AppException {
  const UnauthorizedException(
    super.message, {
    super.statusCode,
    super.requestId,
    super.fromApi,
    super.cause,
    super.stackTrace,
  });
}

/// Accès refusé par le serveur (ex. contenu réservé aux membres Premium —
/// les droits sont TOUJOURS décidés côté serveur).
final class ForbiddenException extends AppException {
  const ForbiddenException(
    super.message, {
    super.statusCode,
    super.requestId,
    super.fromApi,
    super.cause,
    super.stackTrace,
  });
}

/// Données saisies invalides (validation serveur ou locale).
///
/// SANS statut HTTP, c'est un refus LOCAL, décidé avant tout envoi : son
/// [message] est alors une phrase écrite pour la personne, et les écrans
/// l'affichent telle quelle (`refusalSentence`).
final class ValidationException extends AppException {
  const ValidationException(
    super.message, {
    this.fieldErrors = const {},
    this.code,
    super.statusCode,
    super.requestId,
    super.fromApi,
    super.cause,
    super.stackTrace,
  });

  /// Erreurs par champ, ex. {'email': 'Adresse invalide'}.
  final Map<String, String> fieldErrors;

  /// Distingue un `CONFLICT` passager d'un `IDENTIFIER_CONFLICT` qui ne
  /// passera pas.
  @override
  final String? code;
}

/// Erreur inattendue, non classifiée.
final class UnknownException extends AppException {
  const UnknownException(
    super.message, {
    super.cause,
    super.stackTrace,
    super.transport,
    super.transportDetail,
  });
}
