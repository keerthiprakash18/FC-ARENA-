import { describe, expect, it, vi } from 'vitest';
import { PublicGrowthService } from './public-growth.service.js';

describe('PublicGrowthService', () => {
  it('lists only PUBLIC tournaments and maps approved counts safely', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        code: 'GLOBAL-CUP',
        name: 'Global Cup',
        logoUrl: null,
        status: 'ACTIVE',
        mode: 'SOLO',
        format: 'KNOCKOUT',
        maxEntries: 32,
        startAt: new Date('2026-12-01T00:00:00.000Z'),
        endAt: null,
        updatedAt: new Date('2026-12-20T00:00:00.000Z'),
        league: { name: 'World League', code: 'WRL', logoUrl: null, region: 'Global' },
        _count: { registrations: 24 },
      },
    ]);
    const service = new PublicGrowthService({ tournament: { findMany } } as never);

    const res = await service.listTournaments({ limit: 500, status: 'DRAFT' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 50,
        where: expect.objectContaining({
          visibility: 'PUBLIC',
          status: { in: ['ACTIVE', 'REGISTRATION_OPEN', 'COMPLETED'] },
        }),
      }),
    );
    expect(res.data.tournaments[0]).toMatchObject({
      code: 'GLOBAL-CUP',
      approvedEntries: 24,
      maxEntries: 32,
    });
  });

  it('records sanitized growth events without PII', async () => {
    const create = vi.fn().mockResolvedValue({ id: '1' });
    const service = new PublicGrowthService({ auditLog: { create } } as never);

    const res = await service.recordGrowthEvent({
      event: 'PLAY_STORE_CLICK',
      source: 'discord',
      refCode: 'fca-0001',
      path: '/public/tournaments/CUP',
    });

    expect(res.data.recorded).toBe(true);
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorUserId: null,
        action: 'GROWTH_EVENT',
        targetId: 'PLAY_STORE_CLICK',
        metadata: expect.objectContaining({
          source: 'discord',
          refCode: 'FCA-0001',
          path: '/public/tournaments/CUP',
        }),
      }),
    });
  });

  it('rejects non-leading-slash paths by storing null', async () => {
    const create = vi.fn().mockResolvedValue({ id: '2' });
    const service = new PublicGrowthService({ auditLog: { create } } as never);

    await service.recordGrowthEvent({
      event: 'SHARE_CARD_DOWNLOAD',
      path: 'https://evil.example/steal',
    });

    expect(create.mock.calls[0][0].data.metadata.path).toBeNull();
  });
});
