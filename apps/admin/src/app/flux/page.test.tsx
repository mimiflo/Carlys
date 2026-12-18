import { ADMIN_PERMISSIONS, type TrafficBatch } from '@carlys/api-contracts';
import { act, screen, within } from '@testing-library/react';
import { type ReactNode, type Ref, useImperativeHandle } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminPermissions, adminToken } from '@/lib/admin-api';
import { type TrafficStreamOptions } from '@/lib/traffic-stream';
import { renderWithQuery } from '@/testing/fixtures';
import { type FluxSceneHandle } from './flux-scene';
import FluxPage from './page';

/**
 * La page « Flux en direct » sans WebGL : la ville est remplacée par un
 * témoin qui note ce qu'on lui demande de rejouer, le flux par une source
 * que le test pilote.
 */
const play = vi.fn();
let stream: TrafficStreamOptions | undefined;

vi.mock('next/navigation', () => ({
  usePathname: () => '/flux',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock('./flux-scene', () => ({
  FluxScene: ({ ref, children }: { ref: Ref<FluxSceneHandle>; children?: ReactNode }) => {
    useImperativeHandle(ref, () => ({ play }));
    return <div data-testid="ville">{children}</div>;
  },
}));
vi.mock('@/lib/traffic-stream', () => ({
  openTrafficStream: (options: TrafficStreamOptions) => {
    stream = options;
    return () => undefined;
  },
}));

const BATCH: TrafficBatch = {
  at: 1,
  windowMs: 250,
  counts: { http: 3, db: 7 },
  errors: { http: 1 },
  events: [
    {
      kind: 'http',
      ms: 18.4,
      ok: true,
      source: 'mobile',
      method: 'GET',
      route: '/api/v1/exercises/:idOrSlug',
      status: 200,
    },
    {
      kind: 'http',
      ms: 52,
      ok: false,
      source: 'admin',
      method: 'POST',
      route: '/api/v1/admin/users/:id',
      status: 503,
    },
    { kind: 'db', ms: 1.2, ok: true },
  ],
  dropped: 7,
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  adminToken.set('jeton-admin');
  adminPermissions.set(ADMIN_PERMISSIONS);
  play.mockClear();
  stream = undefined;
});

afterEach(() => {
  vi.useRealTimers();
  adminToken.clear();
});

function emit(status: Parameters<TrafficStreamOptions['onStatus']>[0]) {
  act(() => stream?.onStatus(status));
}

describe('FluxPage', () => {
  it('passe « En direct », rejoue chaque évènement reçu et tient les chiffres de la minute', async () => {
    renderWithQuery(<FluxPage />);
    emit('live');
    expect(screen.getByText('En direct')).toBeInTheDocument();

    act(() => stream?.onBatch(BATCH));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(play).toHaveBeenCalledTimes(3);
    expect(play).toHaveBeenCalledWith(BATCH.events[0], expect.any(Number));
    const recent = screen.getByRole('list', { name: 'Dernières requêtes' });
    expect(within(recent).getByText('/api/v1/exercises/:idOrSlug')).toBeInTheDocument();
    expect(within(recent).getByText('503')).toBeInTheDocument();
    expect(screen.getAllByText('3').length).toBeGreaterThan(0);
  });

  it('dit que le flux est coupé là où il ne tourne pas, sans ville', () => {
    renderWithQuery(<FluxPage />);
    emit('disabled');

    expect(
      screen.getByText('Le flux en direct est coupé sur cet environnement.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('ville')).not.toBeInTheDocument();
  });

  it('nomme la permission manquante', () => {
    renderWithQuery(<FluxPage />);
    emit('forbidden');

    expect(screen.getByRole('alert')).toHaveTextContent('traffic:read');
  });

  it('dit quand la ville attend : aucune requête depuis trente secondes', async () => {
    renderWithQuery(<FluxPage />);
    emit('live');
    act(() => stream?.onBatch({ ...BATCH, events: [] }));
    await act(() => vi.advanceTimersByTimeAsync(31_000));

    expect(screen.getByText(/Aucune requête depuis 30 secondes/)).toBeInTheDocument();
  });
});
