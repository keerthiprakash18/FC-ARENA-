import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import { UpdateLeagueDto } from './dto/update-league.dto.js';
import { LeagueManagementService } from './league-management.service.js';

const LEAGUE_ID = '22222222-2222-2222-2222-222222222222';
const OWNER_ID = '11111111-1111-1111-1111-111111111111';

function makeMocks(options?: {
  league?: { id: string; name: string; code: string; updatedAt: Date } | null;
  canManageSettings?: boolean;
}) {
  const updatedAt = new Date('2027-01-01T12:00:00.000Z');
  const nextUpdatedAt = new Date('2027-01-01T12:05:00.000Z');
  const league =
    options?.league === undefined
      ? { id: LEAGUE_ID, name: 'FC Arena Old', code: 'FAG-94HBN', updatedAt }
      : options.league;

  const tx = {
    league: {
      update: vi.fn().mockImplementation(async ({ data }) => ({
        id: LEAGUE_ID,
        name: data.name,
        code: 'FAG-94HBN',
        updatedAt: nextUpdatedAt,
      })),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit-1' }),
    },
  };

  const prisma = {
    league: {
      findUnique: vi.fn().mockResolvedValue(league),
    },
    $transaction: vi.fn().mockImplementation(async (callback) => callback(tx)),
  };

  const authorization = {
    hasLeaguePermission: vi.fn().mockResolvedValue(options?.canManageSettings ?? true),
  };

  const service = new LeagueManagementService(prisma as never, authorization as never);
  return { service, prisma, tx, authorization };
}

describe('League rename', () => {
  it('renames a league, preserves its invite code, and records an audit log', async () => {
    const { service, tx, authorization } = makeMocks();

    const result = await service.updateLeagueName(OWNER_ID, LEAGUE_ID, {
      name: '  FC Arena Champions  ',
    });

    expect(authorization.hasLeaguePermission).toHaveBeenCalledWith(
      OWNER_ID,
      LEAGUE_ID,
      'MANAGE_SETTINGS',
    );
    expect(tx.league.update).toHaveBeenCalledWith({
      where: { id: LEAGUE_ID },
      data: { name: 'FC Arena Champions' },
      select: { id: true, name: true, code: true, updatedAt: true },
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        actorUserId: OWNER_ID,
        action: 'LEAGUE_RENAMED',
        targetType: 'League',
        targetId: LEAGUE_ID,
        scopeType: 'LEAGUE',
        scopeId: LEAGUE_ID,
        beforeData: { name: 'FC Arena Old' },
        afterData: { name: 'FC Arena Champions' },
        metadata: { leagueId: LEAGUE_ID, leagueCode: 'FAG-94HBN' },
      },
    });
    expect(result.success).toBe(true);
    expect(result.data.league.name).toBe('FC Arena Champions');
    expect(result.data.league.code).toBe('FAG-94HBN');
  });

  it('returns cleanly without writing when the trimmed name is unchanged', async () => {
    const { service, prisma, tx } = makeMocks();

    const result = await service.updateLeagueName(OWNER_ID, LEAGUE_ID, {
      name: '  FC Arena Old  ',
    });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.league.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    expect(result.data.league.name).toBe('FC Arena Old');
    expect(result.data.league.code).toBe('FAG-94HBN');
  });

  it('rejects users without MANAGE_SETTINGS permission', async () => {
    const { service, prisma } = makeMocks({ canManageSettings: false });

    await expect(
      service.updateLeagueName('member-id', LEAGUE_ID, { name: 'New Name' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns NotFoundException when the league does not exist', async () => {
    const { service, authorization } = makeMocks({ league: null });

    await expect(
      service.updateLeagueName(OWNER_ID, LEAGUE_ID, { name: 'New Name' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(authorization.hasLeaguePermission).not.toHaveBeenCalled();
  });

  it('rejects names shorter than 3 characters or longer than 120 characters', async () => {
    const { service, prisma } = makeMocks();

    await expect(
      service.updateLeagueName(OWNER_ID, LEAGUE_ID, { name: '  ab  ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updateLeagueName(OWNER_ID, LEAGUE_ID, { name: 'a'.repeat(121) }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('trims and validates UpdateLeagueDto payloads', async () => {
    const valid = plainToInstance(UpdateLeagueDto, { name: '  Global Cup  ' });
    expect(valid.name).toBe('Global Cup');
    expect(await validate(valid)).toHaveLength(0);

    const blank = plainToInstance(UpdateLeagueDto, { name: '    ' });
    expect((await validate(blank)).length).toBeGreaterThan(0);

    const tooLong = plainToInstance(UpdateLeagueDto, { name: 'x'.repeat(121) });
    expect((await validate(tooLong)).length).toBeGreaterThan(0);

    const nonString = plainToInstance(UpdateLeagueDto, { name: 12345 });
    expect((await validate(nonString)).length).toBeGreaterThan(0);
  });
});
