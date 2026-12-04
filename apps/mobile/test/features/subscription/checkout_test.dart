import 'package:carlys_mobile/core/errors/app_exception.dart';
import 'package:carlys_mobile/core/utilities/external_links.dart';
import 'package:carlys_mobile/features/subscription/data/repositories/subscription_repository_impl.dart';
import 'package:carlys_mobile/features/subscription/domain/entities/subscription.dart';
import 'package:carlys_mobile/features/subscription/presentation/providers/subscription_providers.dart';
import 'package:carlys_mobile/features/subscription/presentation/widgets/subscription_offers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/fake_subscription_repository.dart';

/// LE CHEMIN D'ACHAT.
///
/// Ce qui compte n'est pas qu'un bouton s'anime : c'est que l'application ne
/// s'accorde JAMAIS Premium elle-même. Elle ouvre une page de paiement, et
/// le droit revient du serveur, sur webhook signé, une fois l'argent
/// encaissé. Un écran qui déciderait du droit au retour de la page suffirait
/// à contourner la caisse.
void main() {
  ProviderContainer containerFor(
    FakeSubscriptionRepository repository, {
    List<Uri>? opened,
    bool canOpen = true,
  }) {
    final container = ProviderContainer(
      overrides: [
        subscriptionRepositoryProvider.overrideWithValue(repository),
        externalLinkOpenerProvider.overrideWithValue((url) async {
          opened?.add(url);
          return canOpen;
        }),
      ],
    );
    addTearDown(container.dispose);
    return container;
  }

  const offer = SubscriptionOffer(
    id: 'premium-annuel',
    name: 'Premium annuel',
    period: OfferPeriod.year,
    amountCents: 7990,
    currency: 'EUR',
    monthlyEquivalentCents: 666,
    trialDays: 7,
    isRecommended: true,
    savingPercent: 33,
  );

  test('l’achat ouvre la page du prestataire, et rien d’autre', () async {
    final repository = FakeSubscriptionRepository(checkoutAvailable: true);
    final opened = <Uri>[];
    final container = containerFor(repository, opened: opened);
    // Un écran regarde le plan, comme pendant un vrai achat.
    final watching = container.listen(planStatusProvider, (_, __) {});
    addTearDown(watching.close);
    await container.read(planStatusProvider.future);

    final outcome = await container
        .read(subscriptionActionsProvider)
        .buy(offer);

    expect(outcome, isA<CheckoutOpened>());
    expect(opened.single.toString(), 'https://paiement.exemple/session');
    // Le plan reste celui du serveur : l'app n'a rien accordé.
    final plan = await container.read(planStatusProvider.future);
    expect(plan.isPremium, isFalse);
    // Et rien n'a été relu : le navigateur vient à peine de s'ouvrir, la
    // relecture appartient au retour dans l'application.
    expect(repository.planStatusReads, 1);
  });

  test(
    'l’identifiant d’appareil voyage : rejouer n’ouvre pas deux paiements',
    () async {
      // Ce test ne REJOUAIT rien : il n'appelait `buy()` qu'une fois et
      // n'exigeait de l'identifiant que `isNotEmpty`. Il restait donc vert
      // alors que la production violait déjà ce que son titre promet —
      // `_uuid.v4()` était appelé à CHAQUE appel, donc deux appuis donnaient
      // deux clés d'idempotence, donc deux sessions de paiement chez le
      // fournisseur. Un double appui sur un bouton qui met une seconde à
      // ouvrir un navigateur suffisait.
      final repository = FakeSubscriptionRepository(checkoutAvailable: true);
      final container = containerFor(repository);
      final actions = container.read(subscriptionActionsProvider);

      await actions.buy(offer);
      await actions.buy(offer);

      expect(repository.checkouts, hasLength(2));
      expect(
        repository.checkouts.map((demande) => demande.offerId),
        everyElement('premium-annuel'),
      );
      // LE point : la même clé, donc la même page de paiement.
      expect(
        repository.checkouts.first.id,
        repository.checkouts.last.id,
        reason: 'deux demandes pour la même offre partagent leur identifiant',
      );
      expect(repository.checkouts.first.id, isNotEmpty);
    },
  );

  test('deux offres DIFFÉRENTES ont des identifiants différents', () async {
    // Contre-épreuve : un identifiant figé une fois pour toutes passerait le
    // test précédent, et ferait payer l'offre mensuelle sous la clé de
    // l'annuelle.
    final repository = FakeSubscriptionRepository(checkoutAvailable: true);
    final container = containerFor(repository);
    final actions = container.read(subscriptionActionsProvider);

    await actions.buy(offer);
    await actions.buy(
      const SubscriptionOffer(
        id: 'premium-mensuel',
        name: 'Premium mensuel',
        period: OfferPeriod.month,
        amountCents: 999,
        currency: 'EUR',
        monthlyEquivalentCents: 999,
        trialDays: 7,
        isRecommended: false,
      ),
    );

    expect(repository.checkouts, hasLength(2));
    expect(repository.checkouts.first.id, isNot(repository.checkouts.last.id));
  });

  test(
    'paiement non configuré (503) : « pas encore ouvert », pas une panne',
    () async {
      // Le test posait ici un `StateError`, que le dépôt ne lève JAMAIS : il
      // ne mappe que des `AppException`. Il prouvait donc un chemin qui
      // n'existait pas, pendant que le vrai 503 tombait dans l'échec
      // générique — « la page de paiement n'a pas pu s'ouvrir », qui ne dit ni
      // la cause ni la suite.
      final repository = FakeSubscriptionRepository(
        checkoutAvailable: true,
        checkoutError: const ServerException(
          'Le paiement n’est pas configuré.',
          statusCode: 503,
          // L'API décide, à son enveloppe (c'est ce que pose le
          // convertisseur d'erreurs pour sa réponse).
          fromApi: true,
        ),
      );
      final opened = <Uri>[];
      final container = containerFor(repository, opened: opened);

      final outcome = await container
          .read(subscriptionActionsProvider)
          .buy(offer);

      expect(outcome, isA<CheckoutUnavailable>());
      expect(opened, isEmpty);
    },
  );

  test('serveur saturé (503 SERVICE_BUSY) : une panne passagère, pas « pas '
      'encore ouvert »', () async {
    // Le 503 que Nginx pose quand l'API est saturée porte l'enveloppe du
    // contrat, sous SERVICE_BUSY : le paiement est configuré, il faudra
    // seulement réessayer.
    final container = containerFor(
      FakeSubscriptionRepository(
        checkoutAvailable: true,
        checkoutError: const ServerException(
          'Le service est très sollicité : réessaie dans un instant.',
          statusCode: 503,
          code: 'SERVICE_BUSY',
          fromApi: true,
          serviceBusy: true,
        ),
      ),
    );

    expect(
      await container.read(subscriptionActionsProvider).buy(offer),
      isA<CheckoutFailed>(),
    );
  });

  test('hors ligne : le DIRE, au lieu d’une panne générique', () async {
    final container = containerFor(
      FakeSubscriptionRepository(
        checkoutAvailable: true,
        checkoutError: const NetworkException('hors ligne'),
      ),
    );

    expect(
      await container.read(subscriptionActionsProvider).buy(offer),
      isA<CheckoutOffline>(),
    );
  });

  test('refus MÉTIER : le message du serveur passe tel quel', () async {
    // « Cet abonnement est déjà actif. Gère-le depuis Mon abonnement. » dit
    // la cause ET la suite ; l'écran répondait « la page de paiement n'a pas
    // pu s'ouvrir », qui est faux et ne mène nulle part.
    final container = containerFor(
      FakeSubscriptionRepository(
        checkoutAvailable: true,
        checkoutError: const ValidationException(
          'Cet abonnement est déjà actif. Gère-le depuis « Mon abonnement ».',
        ),
      ),
    );

    final outcome = await container
        .read(subscriptionActionsProvider)
        .buy(offer);

    expect(outcome, isA<CheckoutRefused>());
    expect((outcome as CheckoutRefused).message, contains('déjà actif'));
  });

  test('un appareil sans navigateur le DIT au lieu de rester muet', () async {
    final container = containerFor(
      FakeSubscriptionRepository(checkoutAvailable: true),
      canOpen: false,
    );

    expect(
      await container.read(subscriptionActionsProvider).buy(offer),
      isA<CheckoutCannotOpen>(),
    );
  });

  group('gestion de l’abonnement', () {
    // LE PORTAIL. Comme l'achat : l'application ouvre une porte chez le
    // prestataire, et ne décide de rien. Résilier, changer de carte, lire
    // ses factures se fait là-bas ; le serveur l'apprend par webhook.
    test('ouvre le portail du prestataire, et rien d’autre', () async {
      final repository = FakeSubscriptionRepository(isPremium: true);
      final opened = <Uri>[];
      final container = containerFor(repository, opened: opened);

      final outcome = await container
          .read(subscriptionActionsProvider)
          .manage();

      expect(outcome, isA<PortalOpened>());
      expect(opened.single.toString(), 'https://portail.exemple/session');
      expect(repository.portalOpenings, 1);
    });

    test('hors ligne : le portail n’existe pas, et on le dit', () async {
      final repository = FakeSubscriptionRepository(
        isPremium: true,
        portalError: const NetworkException('Serveur injoignable'),
      );
      final opened = <Uri>[];
      final container = containerFor(repository, opened: opened);

      expect(
        await container.read(subscriptionActionsProvider).manage(),
        isA<PortalOffline>(),
      );
      expect(opened, isEmpty);
    });

    test('un refus métier du serveur porte SON message', () async {
      // Un Premium accordé à la main ou par un magasin n'a pas de client
      // chez le prestataire : le serveur refuse et explique.
      final repository = FakeSubscriptionRepository(
        isPremium: true,
        portalError: const ValidationException(
          'Aucun client Stripe pour ce compte.',
        ),
      );
      final container = containerFor(repository);

      final outcome = await container
          .read(subscriptionActionsProvider)
          .manage();

      expect(outcome, isA<PortalRefused>());
      expect(
        (outcome as PortalRefused).message,
        'Aucun client Stripe pour ce compte.',
      );
    });

    test('une panne du serveur ne fait pas semblant', () async {
      final repository = FakeSubscriptionRepository(
        isPremium: true,
        portalError: const ServerException('Bad Gateway', statusCode: 502),
      );
      final container = containerFor(repository);

      expect(
        await container.read(subscriptionActionsProvider).manage(),
        isA<PortalFailed>(),
      );
    });

    test('un appareil sans navigateur le DIT', () async {
      final container = containerFor(
        FakeSubscriptionRepository(isPremium: true),
        canOpen: false,
      );

      expect(
        await container.read(subscriptionActionsProvider).manage(),
        isA<PortalCannotOpen>(),
      );
    });
  });

  group('affichage des prix', () {
    test('les centimes ne s’affichent que s’ils existent', () {
      // « 80,00 € » alourdit une comparaison de prix pour ne rien dire de
      // plus que « 80 € ».
      expect(formatOfferPrice(999, 'EUR'), '9,99 €');
      expect(formatOfferPrice(8000, 'EUR'), '80 €');
      expect(formatOfferPrice(7990, 'EUR'), '79,90 €');
    });

    test('une devise inconnue s’écrit telle quelle, sans symbole inventé', () {
      expect(formatOfferPrice(1200, 'CHF'), '12 CHF');
    });
  });
}
