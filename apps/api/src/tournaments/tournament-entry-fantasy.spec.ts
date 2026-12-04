import { describe, expect, it, vi } from 'vitest';
import { TournamentEntriesService } from './tournament-entries.service.js';

function harness(status?: 'DRAFT' | 'OPEN' | 'PAUSED' | 'COMPLETED' | 'CANCELLED', valuations = 0, squads = 0) {
  const tx = {
    $queryRaw: vi.fn(async (sql: TemplateStringsArray) => String(sql).includes('to_regclass') ? [{ available: Boolean(status) }] : []),
    tournament: { findUnique: vi.fn().mockResolvedValue({ status: 'REGISTRATION_CLOSED' }) },
    fixture: { count: vi.fn().mockResolvedValue(0) },
    tournamentRegistration: { findUnique: vi.fn().mockResolvedValue({ id: 'entry', tournamentId: 'tournament' }), delete: vi.fn().mockResolvedValue({}) },
    fantasyAsset: {
      findMany: vi.fn().mockResolvedValue(status ? [{ id: 'asset', contestId: 'contest', _count: { valuations },
        contest: { status, rounds: [{ _count: { squads } }] } }] : []),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    tournament: { findUnique: vi.fn().mockResolvedValue({ id: 'tournament', leagueId: 'league', status: 'REGISTRATION_CLOSED' }) },
    $transactionWithRetry: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work(tx)),
  };
  const authorization = { assertCanManageTournamentPermission: vi.fn() };
  return { tx, prisma, authorization, service: new TournamentEntriesService(prisma as never, authorization as never) };
}

describe('Tournament participant deletion with optional Fantasy dependencies', () => {
  it('preserves legacy deletion before Fantasy tables are installed', async () => {
    const { service, tx } = harness();
    await expect(service.deleteEntry('admin', 'tournament', 'entry')).resolves.toMatchObject({ success: true });
    expect(tx.fantasyAsset.findMany).not.toHaveBeenCalled();
    expect(tx.tournamentRegistration.delete).toHaveBeenCalledWith({ where: { id: 'entry' } });
  });

  it.each(['DRAFT', 'CANCELLED'] as const)('removes an unused %s asset and its eligible registration in one transaction with an audit', async status => {
    const { service, tx, prisma } = harness(status);
    await service.deleteEntry('admin', 'tournament', 'entry');
    expect(tx.fantasyAsset.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['asset'] } } });
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: 'FANTASY_DRAFT_ASSETS_REMOVED', targetId: 'contest',
      metadata: { operation: 'TOURNAMENT_ENTRY_DELETE', registrationId: 'entry', assetIds: ['asset'] },
    }) });
    expect(prisma.$transactionWithRetry).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable', timeout: 30000 });
  });

  it.each(['OPEN', 'PAUSED', 'COMPLETED'] as const)('protects %s Fantasy assets with an actionable withdrawal conflict', async status => {
    const { service, tx } = harness(status);
    await expect(service.deleteEntry('admin', 'tournament', 'entry')).rejects.toThrow(/withdraw this entry to preserve fantasy history/i);
    expect(tx.fantasyAsset.deleteMany).not.toHaveBeenCalled();
    expect(tx.tournamentRegistration.delete).not.toHaveBeenCalled();
  });

  it('retains valued assets from an archived cancelled contest', async () => {
    const { service, tx } = harness('CANCELLED', 1);
    await expect(service.deleteEntry('admin', 'tournament', 'entry')).rejects.toThrow(/withdraw this entry to preserve fantasy history/i);
    expect(tx.fantasyAsset.deleteMany).not.toHaveBeenCalled();
    expect(tx.tournamentRegistration.delete).not.toHaveBeenCalled();
  });

  it.each([[1, 0], [0, 1]])('also preserves unexpected draft valuations or squads (%i/%i)', async (valuations, squads) => {
    const { service, tx } = harness('DRAFT', valuations, squads);
    await expect(service.deleteEntry('admin', 'tournament', 'entry')).rejects.toThrow(/preserve fantasy history/i);
    expect(tx.fantasyAsset.deleteMany).not.toHaveBeenCalled();
  });

  it('rechecks tournament lifecycle inside the same transaction before removing references', async () => {
    const { service, tx } = harness('DRAFT');
    tx.tournament.findUnique.mockResolvedValueOnce({ status: 'ACTIVE' });
    await expect(service.deleteEntry('admin', 'tournament', 'entry')).rejects.toThrow();
    expect(tx.fantasyAsset.deleteMany).not.toHaveBeenCalled();
    expect(tx.tournamentRegistration.delete).not.toHaveBeenCalled();
  });

  it('requires participant permission before opening a deletion transaction', async () => {
    const { service, authorization, prisma } = harness('DRAFT');
    authorization.assertCanManageTournamentPermission.mockRejectedValueOnce(new Error('forbidden'));
    await expect(service.deleteEntry('player', 'tournament', 'entry')).rejects.toThrow('forbidden');
    expect(prisma.$transactionWithRetry).not.toHaveBeenCalled();
  });
});
