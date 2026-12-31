import { describe, expect, it, vi } from 'vitest';
import { AnnouncementAudienceService, announcementNotificationsEnabled } from './announcement-audience.service.js';

function setup() {
  const prisma = {
    league: { findUnique: vi.fn().mockResolvedValue({ id: 'league-1', name: 'Arena League' }) },
    tournament: { findUnique: vi.fn().mockResolvedValue({ id: 'tournament-1', leagueId: 'league-1', name: 'Arena Cup', createdByUserId: 'creator-1' }) },
    tournamentAdmin: { findUnique: vi.fn().mockResolvedValue(null) },
    announcement: { findUnique: vi.fn() }, user: { findFirst: vi.fn() },
  };
  const authorization = { isSuperAdmin: vi.fn().mockResolvedValue(false), isLeagueAdmin: vi.fn().mockResolvedValue(false), canManageTournament: vi.fn().mockResolvedValue(false) };
  return { prisma, authorization, service: new AnnouncementAudienceService(prisma as never, authorization as never) };
}

describe('scoped announcement authorization and recipients', () => {
  it('reserves community-wide publishing for super admins', async () => {
    const { service, authorization } = setup();
    await expect(service.resolvePublisherScope('ordinary-admin', { title: 'Notice', body: 'Important update' })).rejects.toThrow('Choose a league or tournament');
    authorization.isSuperAdmin.mockResolvedValue(true);
    expect(await service.resolvePublisherScope('super-admin', { title: 'Notice', body: 'Important update' })).toMatchObject({ leagueId: null, tournamentId: null });
  });
  it('rejects an administrator posting to another league', async () => {
    const { service, authorization } = setup();
    await expect(service.resolvePublisherScope('admin-1', { scope: 'LEAGUE', leagueId: 'league-1', title: 'Notice', body: 'Important update' })).rejects.toThrow('administrator access');
    authorization.isLeagueAdmin.mockResolvedValue(true);
    expect(await service.resolvePublisherScope('admin-1', { scope: 'LEAGUE', leagueId: 'league-1', title: 'Notice', body: 'Important update' })).toMatchObject({ leagueId: 'league-1', tournamentId: null });
  });
  it('allows assigned tournament admins only within their own tournament', async () => {
    const { service, prisma } = setup();
    const input = { scope: 'TOURNAMENT' as const, tournamentId: 'tournament-1', title: 'Notice', body: 'Important update' };
    await expect(service.resolvePublisherScope('admin-1', input)).rejects.toThrow('administrator access');
    prisma.tournamentAdmin.findUnique.mockResolvedValue({ role: 'VIEWER', permissions: ['VIEW_REPORTS'] });
    await expect(service.resolvePublisherScope('admin-1', input)).rejects.toThrow('administrator access');
    prisma.tournamentAdmin.findUnique.mockResolvedValue({ role: 'ADMIN', permissions: ['MANAGE_FIXTURES'] });
    expect(await service.resolvePublisherScope('admin-1', input)).toMatchObject({ leagueId: 'league-1', tournamentId: 'tournament-1' });
    expect(prisma.tournamentAdmin.findUnique).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { tournamentId_userId: { tournamentId: 'tournament-1', userId: 'admin-1' } },
      select: { role: true, permissions: true },
    }));
  });
  it('rejects VIEW_REPORTS-only league admins when hasLeaguePermission is available', async () => {
    const { service, authorization } = setup();
    (authorization as Record<string, unknown>).hasLeaguePermission = vi.fn().mockResolvedValue(false);
    authorization.isLeagueAdmin.mockResolvedValue(true);
    await expect(service.resolvePublisherScope('viewer-admin', { scope: 'LEAGUE', leagueId: 'league-1', title: 'Notice', body: 'Important update' })).rejects.toThrow('administrator access');
  });
  it('rejects mixed scope ids instead of silently changing the audience', async () => {
    const { service } = setup();
    await expect(service.resolvePublisherScope('admin-1', { scope: 'LEAGUE', leagueId: 'league-1', tournamentId: 'tournament-1', title: 'Notice', body: 'Important update' })).rejects.toThrow('Choose one league');
  });
  it('targets approved SOLO/DUO/TEAM members and admins, without broadcasting to unrelated league members', () => {
    const { service } = setup();
    const where = service.recipientWhere({ leagueId: 'league-1', tournamentId: 'tournament-1', name: 'Cup', createdByUserId: 'creator' });
    expect(where).toMatchObject({ status: 'ACTIVE', OR: expect.arrayContaining([
      { tournamentEntryMemberships: { some: { tournamentId: 'tournament-1', registration: { status: 'APPROVED' } } } },
      { tournamentAdminRoles: { some: { tournamentId: 'tournament-1' } } },
    ]) });
    expect(JSON.stringify(where)).not.toContain('leagueMemberships');
  });
  it('rechecks audience and notification opt-out immediately before phone delivery', async () => {
    const { service, prisma } = setup();
    prisma.announcement.findUnique.mockResolvedValue({ status: 'PUBLISHED', leagueId: 'league-1', tournamentId: null, tournament: null });
    prisma.user.findFirst.mockResolvedValue(null);
    expect(await service.canDeliver('removed-member', 'notice-1')).toBe(false);
    prisma.user.findFirst.mockResolvedValue({ notificationPreferences: { announcements: false } });
    expect(await service.canDeliver('member', 'notice-1')).toBe(false);
    prisma.user.findFirst.mockResolvedValue({ notificationPreferences: null });
    expect(await service.canDeliver('member', 'notice-1')).toBe(true);
    expect(announcementNotificationsEnabled({ announcements: false })).toBe(false);
  });
});
