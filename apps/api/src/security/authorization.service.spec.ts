import {
  ForbiddenException,
} from '@nestjs/common';

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  AuthorizationService,
} from './authorization.service.js';

describe(
  'AuthorizationService',
  () => {
    let prisma: any;
    let service:
      AuthorizationService;

    beforeEach(() => {
      prisma = {
        user: {
          findUnique:
            vi.fn(),
        },

        leagueAdmin: {
          findUnique:
            vi.fn(),
        },

        roleAssignment: {
          findUnique:
            vi.fn(),
        },

        tournamentAdmin: {
          findUnique:
            vi.fn().mockResolvedValue(null),
        },

        tournament: {
          findUnique:
            vi.fn(),
        },

        match: {
          findUnique:
            vi.fn(),
        },
      };

      service =
        new AuthorizationService(
          prisma,
        );
    });

    it(
      'allows SUPER_ADMIN to manage any league',
      async () => {
        prisma.user.findUnique.mockResolvedValue({
          role:
            'SUPER_ADMIN',
        });

        await expect(
          service.isLeagueAdmin(
            'super-user',
            'league-1',
          ),
        ).resolves.toBe(
          true,
        );

        expect(
          prisma.leagueAdmin
            .findUnique,
        ).not.toHaveBeenCalled();
      },
    );

    it(
      'allows an assigned League Admin',
      async () => {
        prisma.user.findUnique.mockResolvedValue({
          role:
            'PLAYER',
        });

        prisma.leagueAdmin.findUnique.mockResolvedValue({
          id:
            'admin-role-1',
        });

        await expect(
          service.isLeagueAdmin(
            'user-1',
            'league-1',
          ),
        ).resolves.toBe(
          true,
        );
      },
    );

    it(
      'rejects a normal player from League Admin actions',
      async () => {
        prisma.user.findUnique.mockResolvedValue({
          role:
            'PLAYER',
        });

        prisma.leagueAdmin.findUnique.mockResolvedValue(
          null,
        );

        await expect(
          service.assertLeagueAdmin(
            'player-1',
            'league-1',
          ),
        ).rejects.toBeInstanceOf(
          ForbiddenException,
        );
      },
    );

    it(
      'allows tournament creator to manage own tournament',
      async () => {
        prisma.tournament.findUnique.mockResolvedValue({
          id:
            'tournament-1',

          leagueId:
            'league-1',

          createdByUserId:
            'creator-1',
        });

        prisma.user.findUnique.mockResolvedValue({
          role:
            'PLAYER',
        });

        prisma.leagueAdmin.findUnique.mockResolvedValue(
          null,
        );

        await expect(
          service.canManageTournament(
            'creator-1',
            'tournament-1',
          ),
        ).resolves.toBe(
          true,
        );
      },
    );

    it(
      'allows scoped TOURNAMENT_ADMIN',
      async () => {
        prisma.tournament.findUnique.mockResolvedValue({
          id:
            'tournament-1',

          leagueId:
            'league-1',

          createdByUserId:
            'other-user',
        });

        prisma.user.findUnique.mockResolvedValue({
          role:
            'PLAYER',
        });

        prisma.leagueAdmin.findUnique.mockResolvedValue(
          null,
        );

        prisma.roleAssignment.findUnique.mockResolvedValue({
          id:
            'role-1',
        });

        await expect(
          service.canManageTournament(
            'tournament-admin',
            'tournament-1',
          ),
        ).resolves.toBe(
          true,
        );
      },
    );

    it(
      'rejects user with no tournament permission',
      async () => {
        prisma.tournament.findUnique.mockResolvedValue({
          id:
            'tournament-1',

          leagueId:
            'league-1',

          createdByUserId:
            'creator-1',
        });

        prisma.user.findUnique.mockResolvedValue({
          role:
            'PLAYER',
        });

        prisma.leagueAdmin.findUnique.mockResolvedValue(
          null,
        );

        prisma.roleAssignment.findUnique.mockResolvedValue(
          null,
        );

        await expect(
          service.assertCanManageTournament(
            'unauthorized-player',
            'tournament-1',
          ),
        ).rejects.toBeInstanceOf(
          ForbiddenException,
        );
      },
    );

    it(
      'allows MATCH_OFFICIAL to manage fixtures',
      async () => {
        prisma.tournament.findUnique
          .mockResolvedValueOnce({
            id:
              'tournament-1',

            leagueId:
              'league-1',

            createdByUserId:
              'creator-1',
          })
          .mockResolvedValueOnce({
            leagueId:
              'league-1',
          });

        prisma.user.findUnique.mockResolvedValue({
          role:
            'PLAYER',
        });

        prisma.leagueAdmin.findUnique.mockResolvedValue(
          null,
        );

        prisma.roleAssignment.findUnique
          .mockResolvedValueOnce(
            null,
          )
          .mockResolvedValueOnce({
            id:
              'official-role',
          });

        await expect(
          service.canManageFixtures(
            'official-1',
            'tournament-1',
          ),
        ).resolves.toBe(
          true,
        );
      },
    );

    it(
      'allows MATCH_OFFICIAL to verify a result',
      async () => {
        prisma.match.findUnique.mockResolvedValue({
          tournamentId:
            'tournament-1',

          tournament: {
            leagueId:
              'league-1',
          },
        });

        prisma.tournament.findUnique.mockResolvedValue({
          id:
            'tournament-1',

          leagueId:
            'league-1',

          createdByUserId:
            'creator-1',
        });

        prisma.user.findUnique.mockResolvedValue({
          role:
            'PLAYER',
        });

        prisma.leagueAdmin.findUnique.mockResolvedValue(
          null,
        );

        prisma.roleAssignment.findUnique
          .mockResolvedValueOnce(
            null,
          )
          .mockResolvedValueOnce({
            id:
              'official-role',
          });

        await expect(
          service.canVerifyResult(
            'official-1',
            'match-1',
          ),
        ).resolves.toBe(
          true,
        );
      },
    );

    it(
      'rejects normal player from result verification',
      async () => {
        prisma.match.findUnique.mockResolvedValue({
          tournamentId:
            'tournament-1',

          tournament: {
            leagueId:
              'league-1',
          },
        });

        prisma.tournament.findUnique.mockResolvedValue({
          id:
            'tournament-1',

          leagueId:
            'league-1',

          createdByUserId:
            'creator-1',
        });

        prisma.user.findUnique.mockResolvedValue({
          role:
            'PLAYER',
        });

        prisma.leagueAdmin.findUnique.mockResolvedValue(
          null,
        );

        prisma.roleAssignment.findUnique.mockResolvedValue(
          null,
        );

        await expect(
          service.assertCanVerifyResult(
            'normal-player',
            'match-1',
          ),
        ).rejects.toBeInstanceOf(
          ForbiddenException,
        );
      },
    );

    it(
      'locks Event Cup tournaments strictly to SUPER_ADMIN even for league owners and officials',
      async () => {
        prisma.tournament.findUnique.mockResolvedValue({
          id: 'event-tour-1',
          leagueId: 'league-1',
          createdByUserId: 'league-owner',
        });
        prisma.match.findUnique.mockResolvedValue({
          tournamentId: 'event-tour-1',
          tournament: { leagueId: 'league-1' },
        });
        prisma.eventCampaign = {
          findUnique: vi.fn().mockResolvedValue({ id: 'camp-1' }),
          findMany: vi.fn().mockResolvedValue([{ tournamentId: 'event-tour-1' }]),
        };

        prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
        await expect(service.canManageTournament('league-owner', 'event-tour-1')).resolves.toBe(false);
        await expect(service.canManageFixtures('league-owner', 'event-tour-1')).resolves.toBe(false);
        await expect(service.canManageStandings('league-owner', 'event-tour-1')).resolves.toBe(false);
        await expect(service.canVerifyResult('league-owner', 'event-match-1')).resolves.toBe(false);
        await expect(service.canManageTournamentAdmins('league-owner', 'event-tour-1')).resolves.toBe(false);
        await expect(service.hasTournamentPermission('league-owner', 'event-tour-1', 'MANAGE_PARTICIPANTS')).resolves.toBe(false);

        prisma.user.findUnique.mockResolvedValue({ role: 'SUPER_ADMIN' });
        await expect(service.canManageTournament('super-owner', 'event-tour-1')).resolves.toBe(true);
        await expect(service.canManageFixtures('super-owner', 'event-tour-1')).resolves.toBe(true);
        await expect(service.canManageStandings('super-owner', 'event-tour-1')).resolves.toBe(true);
        await expect(service.canVerifyResult('super-owner', 'event-match-1')).resolves.toBe(true);

        // Pre-migration rollback safety: P2021 missing event_campaigns table degrades cleanly without crashing.
        prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
        prisma.eventCampaign.findUnique.mockRejectedValueOnce({ code: 'P2021' });
        await expect(service.canManageTournament('league-owner', 'event-tour-1')).resolves.toBe(true);
      },
    );
  },
);
