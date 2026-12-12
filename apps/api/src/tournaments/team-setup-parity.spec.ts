import { describe, expect, it, vi } from 'vitest';
import { TournamentsService } from './tournaments.service.js';

function createSetupMock(options?: {
  existingTournament?: Record<string, unknown>;
  hasResultHistory?: boolean;
}) {
  const existing = {
    id: 'tour-1',
    leagueId: 'league-1',
    status: 'DRAFT',
    mode: 'TEAM',
    teamSize: 4,
    competitionFormat: 'LEAGUE_ROUND_ROBIN',
    groupMode: 'SINGLE_GROUP',
    startAt: null,
    endAt: null,
    maxEntries: 8,
    duoAggregateEnabled: false,
    duoGamesPerFixture: 2,
    ...(options?.existingTournament ?? {}),
  };

  let lastCreatedData: Record<string, unknown> | null = null;
  let lastUpdatedData: Record<string, unknown> | null = null;

  const tx = {
    auditLog: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'audit-1' }),
    },
    tournament: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; code?: string } }) =>
        where?.code ? null : existing,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        lastCreatedData = data;
        return { id: 'tour-new', ...data };
      }),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        lastUpdatedData = data;
        return { ...existing, ...data };
      }),
    },
    tournamentAdmin: {
      create: vi.fn().mockResolvedValue({ id: 'admin-1' }),
    },
    tournamentRegistration: {
      count: vi.fn().mockResolvedValue(0),
    },
    resultSubmission: {
      findFirst: vi.fn().mockResolvedValue(options?.hasResultHistory ? { id: 'res-1' } : null),
    },
  };

  const prisma = {
    $transactionWithRetry: vi.fn((work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    $transaction: vi.fn((work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    tournament: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; code?: string } }) =>
        where?.code ? null : existing,
      ),
    },
  };

  const auth = {
    assertLeaguePermission: vi.fn().mockResolvedValue(undefined),
    assertCanManageTournamentPermission: vi.fn().mockResolvedValue(undefined),
  };

  return {
    prisma,
    tx,
    auth,
    service: new TournamentsService(prisma as never, auth as never),
    getCreated: () => lastCreatedData,
    getUpdated: () => lastUpdatedData,
  };
}

describe('TEAM tournament aggregate setup parity', () => {
  it('enables duoAggregateEnabled and sets duoGamesPerFixture = teamSize on new TEAM tournaments', async () => {
    const { service, getCreated } = createSetupMock();
    await service.createTournament('owner-1', 'league-1', {
      name: 'Quad Cup',
      mode: 'TEAM',
      teamSize: 4,
      competitionFormat: 'LEAGUE_ROUND_ROBIN',
      maxEntries: 8,
    } as never);

    expect(getCreated()).toMatchObject({
      mode: 'TEAM',
      teamSize: 4,
      duoAggregateEnabled: true,
      duoGamesPerFixture: 4,
    });
  });

  it('keeps duoGamesPerFixture = 4 for DUO and duoAggregateEnabled = false for SOLO', async () => {
    const duo = createSetupMock();
    await duo.service.createTournament('owner-1', 'league-1', {
      name: 'Duo Cup',
      mode: 'DUO',
      competitionFormat: 'LEAGUE_ROUND_ROBIN',
      maxEntries: 8,
    } as never);
    expect(duo.getCreated()).toMatchObject({
      mode: 'DUO',
      teamSize: 2,
      duoAggregateEnabled: true,
      duoGamesPerFixture: 4,
    });

    const solo = createSetupMock();
    await solo.service.createTournament('owner-1', 'league-1', {
      name: 'Solo Cup',
      mode: 'SOLO',
      competitionFormat: 'LEAGUE_ROUND_ROBIN',
      maxEntries: 8,
    } as never);
    expect(solo.getCreated()).toMatchObject({
      mode: 'SOLO',
      teamSize: 1,
      duoAggregateEnabled: false,
      duoGamesPerFixture: 2,
    });
  });

  it('enables aggregate scoring on Draft TEAM setup without result history while preserving historical Drafts with results', async () => {
    const freshDraft = createSetupMock({ hasResultHistory: false });
    await freshDraft.service.updateTournamentSetup('owner-1', 'tour-1', {
      mode: 'TEAM',
      teamSize: 5,
    } as never);
    expect(freshDraft.getUpdated()).toMatchObject({
      mode: 'TEAM',
      teamSize: 5,
      duoAggregateEnabled: true,
      duoGamesPerFixture: 5,
    });

    const legacyDraft = createSetupMock({ hasResultHistory: true });
    await legacyDraft.service.updateTournamentSetup('owner-1', 'tour-1', {
      name: 'Renamed Legacy Cup',
    } as never);
    expect(legacyDraft.getUpdated()).toMatchObject({
      teamSize: 4,
      duoAggregateEnabled: false,
      duoGamesPerFixture: 2,
    });
  });
});
