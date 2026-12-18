import { ADMIN_PERMISSIONS } from '@carlys/api-contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  type RenderOptions,
} from '@testing-library/react';
import { type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_PERMISSIONS, adminPermissions, adminToken } from '@/lib/admin-api';
import { testQueryClient } from '@/testing/fixtures';
import { firstAllowedRoute } from './admin-nav';
import { AdminShell } from './admin-shell';

/**
 * Le back-office recevait les permissions de l'administrateur à la connexion
 * et les jetait : la barre de navigation montrait les six entrées à tout le
 * monde, et l'accueil était `/users` pour tout le monde. Un « content-manager »
 * atterrissait donc sur une page qu'il n'a pas le droit de lire, avec un
 * message lui conseillant de se reconnecter — ce qui n'y changeait rien.
 */

const routerReplace = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/exercises',
  useRouter: () => ({ replace: routerReplace, push: vi.fn() }),
}));

// Les trois rôles que `ADMIN_ROLES` (apps/api) projette dans la base, recopiés
// ici parce que le back-office ne dépend pas de l'API — seule la liste des
// permissions est partagée, et le rôle « superadmin » EST cette liste.
const SUPER_ADMIN: readonly string[] = ADMIN_PERMISSIONS;
const CONTENT_MANAGER = [
  'exercise:read',
  'exercise:publish',
  'exercise:write',
  'media:read',
  'media:write',
];
const SUPPORT = ['user:read', 'audit:read', 'community:moderate'];

// La coquille vide le cache de la session qui finit : elle vit sous un client.
let client = testQueryClient();
function WithQuery({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
function render(ui: ReactElement, options: RenderOptions = {}) {
  return rtlRender(ui, { wrapper: WithQuery, ...options });
}

function liens(): string[] {
  return screen
    .getAllByRole('link')
    .map((lien) => lien.textContent ?? '')
    .filter((texte) => texte !== 'Carlys Admin');
}

afterEach(() => {
  // Démonter d'abord : effacer la session sous une coquille encore montée la
  // fait re-rendre, et sa redirection débordait sur le test suivant.
  cleanup();
  adminToken.clear();
  routerReplace.mockClear();
  client = testQueryClient();
});

describe('firstAllowedRoute', () => {
  it('rend la première entrée que les permissions autorisent RÉELLEMENT', () => {
    // La vue d'ensemble exige `user:read`, comme ses chiffres clés.
    expect(firstAllowedRoute(SUPER_ADMIN)).toBe('/overview');
    expect(firstAllowedRoute(SUPPORT)).toBe('/overview');
    expect(firstAllowedRoute(CONTENT_MANAGER)).toBe('/exercises');
    expect(firstAllowedRoute(['audit:read'])).toBe('/audit');
    expect(firstAllowedRoute(['community:moderate'])).toBe('/reports');
  });

  // Sans permission connue, mieux vaut une page qui répondra 403 en clair
  // qu'une redirection vers nulle part : le serveur reste le juge.
  it('retombe sur /users quand aucune entrée n’est autorisée', () => {
    expect(firstAllowedRoute([])).toBe('/users');
    expect(firstAllowedRoute(['une:permission:inconnue'])).toBe('/users');
  });
});

describe('AdminShell', () => {
  it('ne montre à un content-manager que les pages qu’il peut ouvrir', () => {
    adminToken.set('jeton-admin');
    adminPermissions.set(CONTENT_MANAGER);

    render(<AdminShell title="Exercices">contenu</AdminShell>);

    expect(liens()).toEqual(['Exercices', 'Catégories', 'Médias']);
    expect(screen.queryByRole('link', { name: 'Utilisateurs' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Signalements' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Journal d’audit' })).not.toBeInTheDocument();
  });

  it('montre les huit entrées à qui a toutes les permissions', () => {
    adminToken.set('jeton-admin');
    adminPermissions.set(SUPER_ADMIN);

    render(<AdminShell title="Utilisateurs">contenu</AdminShell>);

    expect(liens()).toEqual([
      'Vue d’ensemble',
      'Flux en direct',
      'Utilisateurs',
      'Signalements',
      'Exercices',
      'Catégories',
      'Médias',
      'Journal d’audit',
    ]);
  });

  it('ramène le logo à la première page autorisée, pas à /users', () => {
    adminToken.set('jeton-admin');
    adminPermissions.set(CONTENT_MANAGER);

    render(<AdminShell title="Exercices">contenu</AdminShell>);

    expect(screen.getByRole('link', { name: 'Carlys Admin' })).toHaveAttribute(
      'href',
      '/exercises',
    );
  });

  // Permissions absentes (session ouverte avant cette version) : on ne cache
  // rien d'utile en montrant une barre vide — la page elle-même dira le reste.
  it('sans permissions connues, n’affiche aucune entrée', () => {
    adminToken.set('jeton-admin');

    render(<AdminShell title="Utilisateurs">contenu</AdminShell>);

    expect(liens()).toEqual([]);
    expect(screen.getByText('contenu')).toBeInTheDocument();
  });

  // Un geste refusé en 401 dans un composant enfant (une mutation) ne fait
  // pas re-rendre la coquille : elle doit ÉCOUTER le jeton, pas le relire
  // au hasard d'un rendu.
  it('bascule vers la connexion dès que le client oublie le jeton (401)', () => {
    adminToken.set('jeton-admin');
    adminPermissions.set(SUPER_ADMIN);
    render(<AdminShell title="Utilisateurs">contenu</AdminShell>);
    expect(screen.getByText('contenu')).toBeInTheDocument();

    act(() => adminToken.expire());

    expect(routerReplace).toHaveBeenCalledWith('/login');
    expect(screen.queryByText('contenu')).not.toBeInTheDocument();
  });

  // Le HTML pré-rendu au build (aucun jeton) était un `<body>` vide : rien à
  // peindre avant l'hydratation. La coquille et son titre y sont désormais ;
  // le contenu et la navigation, qui dépendent de la session, non.
  it('fin de session : les données admin en cache partent, le reste demeure', () => {
    adminToken.set('jeton-admin');
    adminPermissions.set(SUPER_ADMIN);
    client.setQueryData(['admin', 'overview'], { users: 1234 });
    client.setQueryData(['api-health'], { status: 'ok' });
    render(<AdminShell title="Utilisateurs">contenu</AdminShell>);

    act(() => adminToken.expire());

    expect(client.getQueryData(['admin', 'overview'])).toBeUndefined();
    expect(client.getQueryData(['api-health'])).toEqual({ status: 'ok' });
  });

  it('sans jeton, rend le titre et la description, jamais le contenu ni la navigation', () => {
    adminPermissions.set(SUPER_ADMIN);

    render(
      <AdminShell title="Utilisateurs" description="Les comptes.">
        contenu
      </AdminShell>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Utilisateurs' })).toBeInTheDocument();
    expect(screen.getByText('Les comptes.')).toBeInTheDocument();
    expect(screen.queryByText('contenu')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toEqual([]);
    expect(routerReplace).toHaveBeenCalledWith('/login');
  });

  // Une page du back-office est rendue au build (statique) : au chargement,
  // React HYDRATE avec l'instantané serveur (aucun jeton), et l'effet de
  // garde s'exécutait avant le rendu qui lit le vrai jeton. Chaque
  // rechargement renvoyait donc un administrateur connecté vers /login.
  it('au chargement d’une page (hydratation), un jeton présent ne renvoie pas vers la connexion', async () => {
    adminToken.set('jeton-admin');
    adminPermissions.set(SUPER_ADMIN);
    const container = document.createElement('div');
    container.innerHTML = renderToString(
      <WithQuery>
        <AdminShell title="Utilisateurs">contenu</AdminShell>
      </WithQuery>,
    );
    document.body.append(container);

    render(<AdminShell title="Utilisateurs">contenu</AdminShell>, { container, hydrate: true });

    expect(await screen.findByText('contenu')).toBeInTheDocument();
    expect(routerReplace).not.toHaveBeenCalled();
    container.remove();
  });

  it('la déconnexion efface AUSSI les permissions, pas seulement le jeton', () => {
    adminToken.set('jeton-admin');
    adminPermissions.set(SUPER_ADMIN);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));

    render(<AdminShell title="Utilisateurs">contenu</AdminShell>);
    fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }));

    expect(adminToken.get()).toBeNull();
    expect(adminPermissions.get()).toEqual([]);
    expect(routerReplace).toHaveBeenCalledWith('/login');
    vi.unstubAllGlobals();
  });

  // Le jeton vit 12 h : sans cet appel, il survivait à la déconnexion. La
  // session locale, elle, n'attend pas la réponse : partir est immédiat.
  it('la déconnexion demande au serveur de révoquer la session, sans l’attendre', () => {
    adminToken.set('jeton-admin');
    const fetchMock = vi.fn().mockReturnValue(new Promise(() => undefined));
    vi.stubGlobal('fetch', fetchMock);

    render(<AdminShell title="Utilisateurs">contenu</AdminShell>);
    fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }));

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3000/api/v1/admin/auth/logout',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(adminToken.get()).toBeNull();
    expect(routerReplace).toHaveBeenCalledWith('/login');
    vi.unstubAllGlobals();
  });
});

describe('adminPermissions', () => {
  /**
   * `useSyncExternalStore` compare les instantanés PAR IDENTITÉ. Une lecture
   * qui reconstruit son tableau à chaque appel fait lever React (« The result
   * of getSnapshot should be cached to avoid an infinite loop ») et la
   * coquille ne rend plus rien. Cette égalité de RÉFÉRENCE est donc la
   * garantie, pas une optimisation.
   */
  it('rend la même référence tant que le stockage n’a pas changé', () => {
    adminPermissions.set(SUPER_ADMIN);

    const premier = adminPermissions.get();
    expect(adminPermissions.get()).toBe(premier);

    adminPermissions.set(CONTENT_MANAGER);
    const second = adminPermissions.get();
    expect(second).not.toBe(premier);
    expect(second).toEqual(CONTENT_MANAGER);
    expect(adminPermissions.get()).toBe(second);
  });

  it('traite un stockage corrompu comme une absence, sans lever', () => {
    window.sessionStorage.setItem('carlys-admin-permissions', '{pas du json');
    expect(adminPermissions.get()).toBe(EMPTY_PERMISSIONS);

    window.sessionStorage.setItem('carlys-admin-permissions', '{"user:read":true}');
    expect(adminPermissions.get()).toBe(EMPTY_PERMISSIONS);

    // Un tableau qui mélange des valeurs : seules les chaînes survivent.
    window.sessionStorage.setItem('carlys-admin-permissions', '["user:read",7,null]');
    expect(adminPermissions.get()).toEqual(['user:read']);
  });

  it('le tiroir prend le focus à l’ouverture et le rend au menu avec Échap', () => {
    adminToken.set('jeton-admin');
    adminPermissions.set(SUPER_ADMIN);
    render(<AdminShell title="Utilisateurs">contenu</AdminShell>);

    const menu = screen.getByRole('button', { name: 'Ouvrir le menu' });
    fireEvent.click(menu);
    expect(screen.getByRole('button', { name: 'Fermer le menu' })).toHaveFocus();
    expect(menu).toHaveAttribute('aria-expanded', 'true');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(menu).toHaveFocus();
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });
});
