import { describe, expect, it, vi } from 'vitest';
import { isPublicGlobalOrEventCupTournament } from './public-tournament-access.js';

describe('isPublicGlobalOrEventCupTournament', () => {
  it('denies PRIVATE tournaments even inside FC ARENA GLOBAL', async () => {
    const prisma = {
      league: { findUnique: vi.fn() },
      eventCampaign: { findFirst: vi.fn() },
    };
    await expect(
      isPublicGlobalOrEventCupTournament(prisma as never, {
        id: 't1',
        leagueId: 'l1',
        visibility: 'PRIVATE',
        league: { name: 'FC ARENA GLOBAL' },
      }),
    ).resolves.toBe(false);
    expect(prisma.eventCampaign.findFirst).not.toHaveBeenCalled();
  });

  it('allows PUBLIC tournaments hosted by FC ARENA GLOBAL without querying event campaigns', async () => {
    const prisma = {
      league: { findUnique: vi.fn() },
      eventCampaign: { findFirst: vi.fn() },
    };
    await expect(
      isPublicGlobalOrEventCupTournament(prisma as never, {
        id: 't2',
        leagueId: 'l1',
        visibility: 'PUBLIC',
        league: { name: '  fc arena global ' },
      }),
    ).resolves.toBe(true);
    expect(prisma.eventCampaign.findFirst).not.toHaveBeenCalled();
  });

  it('allows PUBLIC tournaments linked to an OPEN or LIVE event campaign', async () => {
    const prisma = {
      league: { findUnique: vi.fn().mockResolvedValue({ name: 'Community Cup League' }) },
      eventCampaign: { findFirst: vi.fn().mockResolvedValue({ id: 'ec1' }) },
    };
    await expect(
      isPublicGlobalOrEventCupTournament(prisma as never, {
        id: 't3',
        leagueId: 'l2',
        visibility: 'PUBLIC',
      }),
    ).resolves.toBe(true);
    expect(prisma.league.findUnique).toHaveBeenCalledWith({
      where: { id: 'l2' },
      select: { name: true },
    });
    expect(prisma.eventCampaign.findFirst).toHaveBeenCalledWith({
      where: { tournamentId: 't3', status: { in: ['OPEN', 'LIVE'] } },
      select: { id: true },
    });
  });

  it('denies ordinary PUBLIC league tournaments without an active event campaign', async () => {
    const prisma = {
      league: { findUnique: vi.fn() },
      eventCampaign: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    await expect(
      isPublicGlobalOrEventCupTournament(prisma as never, {
        id: 't4',
        leagueId: 'l3',
        visibility: 'PUBLIC',
        league: { name: 'Ordinary League' },
      }),
    ).resolves.toBe(false);
  });
});
