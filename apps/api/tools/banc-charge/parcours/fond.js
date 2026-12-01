// Ce qui charge l'API sans passer par le téléphone : le back-office (quelques
// administrateurs sur les pages lourdes) et les webhooks d'abonnement SIGNÉS
// (Stripe, RevenueCat), au rythme des renouvellements.
import crypto from 'k6/crypto';
import exec from 'k6/execution';
import http from 'k6/http';
import { compte, marquerPhase, ok, pick, think, URL, uuid } from '../lib.js';

// Écrit par preparer.mjs : les jetons des comptes d'administration.
const ADMINS = __ENV.ADMIN_JETONS ? JSON.parse(open(__ENV.ADMIN_JETONS)).admins : [];
const STRIPE_SECRET = __ENV.STRIPE_WEBHOOK_SECRET || '';
const REVENUECAT_SECRET = __ENV.REVENUECAT_WEBHOOK_SECRET || '';

const entete = (name, extra = {}) => ({
  headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.250.0.2', ...extra },
  tags: { name },
});

export function admin() {
  marquerPhase();
  const jeton = ADMINS[exec.vu.idInTest % Math.max(ADMINS.length, 1)];
  if (!jeton) return think(30, 30);
  const p = entete('admin', { authorization: `Bearer ${jeton}` });
  ok(http.get(`${URL}/admin/overview`, p), 'admin');
  think(5, 15);
  ok(
    http.post(
      `${URL}/admin/users/search`,
      JSON.stringify({ search: pick(['banc-1', 'banc-42', 'banc']) }),
      p,
    ),
    'admin',
    [200, 201],
  );
  think(5, 15);
  ok(http.get(`${URL}/admin/audit-logs`, p), 'admin');
  think(5, 15);
  ok(http.get(`${URL}/admin/community/reports`, p), 'admin');
  ok(http.get(`${URL}/admin/exercises`, p), 'admin');
  think(10, 30);
}

/** Un compte premium du banc (n multiple de 4), comme `semer.sql` le dérive. */
function abonne() {
  return compte(4 * (1 + Math.floor(Math.random() * 2000)));
}

export function webhooks() {
  marquerPhase();
  const maintenant = Math.floor(Date.now() / 1000);
  if (Math.random() < 0.5) {
    const corps = JSON.stringify({
      id: `evt_banc_${uuid()}`,
      type: 'customer.subscription.updated',
      created: maintenant,
      data: {
        object: {
          id: `sub_banc_${uuid().slice(0, 8)}`,
          status: 'active',
          customer: 'cus_banc',
          current_period_end: maintenant + 30 * 86_400,
          metadata: { userId: abonne() },
        },
      },
    });
    const signature = crypto.hmac('sha256', STRIPE_SECRET, `${maintenant}.${corps}`, 'hex');
    ok(
      http.post(
        `${URL}/webhooks/stripe`,
        corps,
        entete('webhook', { 'stripe-signature': `t=${maintenant},v1=${signature}` }),
      ),
      'webhook',
      [200, 201],
    );
  } else {
    const corps = JSON.stringify({
      event: {
        id: uuid(),
        type: 'RENEWAL',
        event_timestamp_ms: Date.now(),
        app_user_id: abonne(),
        product_id: 'banc_mensuel',
        expiration_at_ms: Date.now() + 30 * 86_400_000,
      },
    });
    ok(
      http.post(
        `${URL}/webhooks/revenuecat`,
        corps,
        entete('webhook', { authorization: `Bearer ${REVENUECAT_SECRET}` }),
      ),
      'webhook',
      [200, 201],
    );
  }
}
