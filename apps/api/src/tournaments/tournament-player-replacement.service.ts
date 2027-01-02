import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AuthorizationService } from '../security/authorization.service.js';
import type { ReplaceTournamentPlayerDto, SwapTournamentSlotsDto } from './dto/replace-tournament-player.dto.js';
import { memberSlotTimestamp, resolveSquadSlots, squadSlotLabel } from './team-slots.js';

const conflict = (message: string) => new ConflictException(message);

function submissionContainsUser(duoGames: unknown, userId: string): boolean {
  if (!Array.isArray(duoGames)) return false;
  return duoGames.some((game) => {
    if (!game || typeof game !== 'object') return false;
    const g = game as { homePlayerId?: unknown; awayPlayerId?: unknown };
    return g.homePlayerId === userId || g.awayPlayerId === userId;
  });
}

function countSavedGamesForUsers(
  matches: ReadonlyArray<{ duoGameProgress: unknown }>,
  userIds: ReadonlySet<string>,
): number {
  let count = 0;
  for (const match of matches) {
    const raw = match.duoGameProgress;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const games = (raw as { games?: unknown }).games;
    if (!Array.isArray(games)) continue;
    for (const game of games) {
      if (!game || typeof game !== 'object') continue;
      const g = game as { homePlayerId?: unknown; awayPlayerId?: unknown };
      if (
        (typeof g.homePlayerId === 'string' && userIds.has(g.homePlayerId)) ||
        (typeof g.awayPlayerId === 'string' && userIds.has(g.awayPlayerId))
      ) {
        count += 1;
      }
    }
  }
  return count;
}

@Injectable()
export class TournamentPlayerReplacementService {
  constructor(private readonly prisma: PrismaService, private readonly authorization: AuthorizationService) {}

  private async freezeConfirmedMatches(
    tx: Prisma.TransactionClient,
    tournamentId: string,
    registrationId: string,
  ) {
    // Legacy confirmed results may predate APPLY snapshots. Freeze those
    // rosters before changing any member or slot; never rewrite an existing snapshot.
    const matches = await tx.match.findMany({
      where: {
        tournamentId,
        confirmedResultSubmissionId: { not: null },
        fixture: { OR: [{ homeRegistrationId: registrationId }, { awayRegistrationId: registrationId }] },
      },
      include: {
        fixture: {
          include: {
            homeRegistration: { include: { members: true } },
            awayRegistration: { include: { members: true } },
          },
        },
      },
    });
    for (const match of matches) {
      const side = (reg: typeof match.fixture.homeRegistration) => ({
        registrationId: reg?.id ?? null,
        userIds: reg?.members.map((member) => member.userId) ?? [],
      });
      await tx.matchResultStatEvent.upsert({
        where: {
          resultSubmissionId_type: {
            resultSubmissionId: match.confirmedResultSubmissionId!,
            type: 'APPLY',
          },
        },
        create: {
          tournamentId,
          matchId: match.id,
          resultSubmissionId: match.confirmedResultSubmissionId!,
          type: 'APPLY',
          payload: {
            home: side(match.fixture.homeRegistration),
            away: side(match.fixture.awayRegistration),
          },
        },
        update: {},
      });
    }
  }

  private async loadEntry(
    tx: Prisma.TransactionClient,
    tournamentId: string,
    registrationId: string,
  ) {
    const tournament = await tx.tournament.findUnique({
      where: { id: tournamentId },
      select: { leagueId: true, status: true, mode: true, teamSize: true },
    });
    if (!tournament) throw new NotFoundException('Tournament could not be found.');
    if (['COMPLETED', 'CANCELLED'].includes(tournament.status)) {
      throw conflict('Players cannot be changed in a completed or cancelled tournament.');
    }
    const entry = await tx.tournamentRegistration.findUnique({
      where: { id: registrationId },
      include: {
        group: { select: { name: true } },
        members: {
          orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
          include: {
            user: {
              select: {
                fullName: true,
                player: { select: { playerCode: true, identity: { select: { inGameName: true } } } },
              },
            },
          },
        },
      },
    });
    if (!entry || entry.tournamentId !== tournamentId) {
      throw new NotFoundException('Tournament entry could not be found.');
    }
    if (!['APPROVED', 'PENDING'].includes(entry.status)) {
      throw conflict('Only approved or pending entries can update their players.');
    }
    const resolved = resolveSquadSlots(
      entry.members,
      entry.createdAt,
      entry.registeredByUserId,
      tournament.teamSize,
    );
    return { tournament, entry, resolved };
  }

  private async selection(
    tx: Prisma.TransactionClient,
    tournamentId: string,
    registrationId: string,
    dto: ReplaceTournamentPlayerDto,
  ) {
    const { tournament, entry, resolved } = await this.loadEntry(tx, tournamentId, registrationId);
    const outgoingSlot = resolved.find((item) => item.member.userId === dto.outgoingUserId);
    if (!outgoingSlot) {
      throw conflict('This player is no longer in the entry. Refresh the teams before replacing a player.');
    }
    const player = await tx.player.findUnique({
      where: { playerCode: dto.replacementPlayerCode.trim().toUpperCase() },
      select: {
        userId: true,
        playerCode: true,
        identity: { select: { inGameName: true } },
        user: { select: { fullName: true, status: true } },
      },
    });
    if (!player) throw new BadRequestException('FC ARENA Player ID could not be found.');
    if (player.userId === outgoingSlot.member.userId) {
      throw new BadRequestException('Choose a different player to replace this participant.');
    }
    if (player.user.status !== 'ACTIVE') {
      throw conflict('The replacement player must have an active FC ARENA account.');
    }
    const membership = await tx.leagueMember.findUnique({
      where: { leagueId_userId: { leagueId: tournament.leagueId, userId: player.userId } },
      select: { id: true },
    });
    if (!membership) throw new BadRequestException('The replacement player must join this league first.');
    const existing = await tx.tournamentRegistrationMember.findUnique({
      where: { tournamentId_userId: { tournamentId, userId: player.userId } },
      select: { id: true, registrationId: true },
    });
    if (existing) {
      if (existing.registrationId === registrationId) {
        throw conflict(
          'This player is already in this team. Use "Swap teammate slots" to move them between categories/slots cleanly.',
        );
      }
      throw conflict('The replacement player already belongs to another entry in this tournament.');
    }
    return {
      tournament,
      entry,
      resolved,
      outgoing: outgoingSlot.member,
      outgoingSlotIndex: outgoingSlot.slotIndex,
      outgoingSlotLabel: squadSlotLabel(outgoingSlot.slotIndex, tournament.mode),
      player,
    };
  }

  private async countLiveSavedGames(
    tx: Prisma.TransactionClient,
    tournamentId: string,
    registrationId: string,
    userIds: ReadonlySet<string>,
  ) {
    const unconfirmedMatches = await tx.match.findMany({
      where: {
        tournamentId,
        confirmedResultSubmissionId: null,
        fixture: { OR: [{ homeRegistrationId: registrationId }, { awayRegistrationId: registrationId }] },
      },
      select: { duoGameProgress: true },
    });
    return countSavedGamesForUsers(unconfirmedMatches, userIds);
  }

  private async findPendingSubmissionsForUser(
    tx: Prisma.TransactionClient,
    tournamentId: string,
    registrationId: string,
    userId: string,
  ) {
    const pending = await tx.resultSubmission.findMany({
      where: {
        status: 'PENDING_VERIFICATION',
        match: {
          tournamentId,
          confirmedResultSubmissionId: null,
          fixture: { OR: [{ homeRegistrationId: registrationId }, { awayRegistrationId: registrationId }] },
        },
      },
      select: {
        id: true,
        matchId: true,
        duoGames: true,
        match: {
          select: {
            tournament: {
              select: { duoAggregateEnabled: true },
            },
          },
        },
      },
    });
    return pending.filter(
      (sub) =>
        sub.match?.tournament?.duoAggregateEnabled === false ||
        !Array.isArray(sub.duoGames) ||
        submissionContainsUser(sub.duoGames, userId),
    );
  }

  async preview(userId: string, tournamentId: string, registrationId: string, dto: ReplaceTournamentPlayerDto) {
    await this.authorization.assertCanManageTournamentPermission(userId, tournamentId, 'MANAGE_PARTICIPANTS');
    const { entry, outgoing, outgoingSlotIndex, outgoingSlotLabel, player } = await this.selection(
      this.prisma,
      tournamentId,
      registrationId,
      dto,
    );
    const fixtureWhere = {
      tournamentId,
      OR: [{ homeRegistrationId: registrationId }, { awayRegistrationId: registrationId }],
    };
    const [fixtureCount, confirmedMatchCount, liveSavedGameCount, pendingOutgoingSubmissions] = await Promise.all([
      this.prisma.fixture.count({ where: fixtureWhere }),
      this.prisma.fixture.count({
        where: { ...fixtureWhere, match: { is: { confirmedResultSubmissionId: { not: null } } } },
      }),
      this.countLiveSavedGames(this.prisma, tournamentId, registrationId, new Set([outgoing.userId])),
      this.findPendingSubmissionsForUser(this.prisma, tournamentId, registrationId, outgoing.userId),
    ]);
    return {
      success: true,
      data: {
        entry: { id: entry.id, name: entry.entryName, groupName: entry.group?.name ?? null },
        outgoing: {
          id: outgoing.userId,
          name: outgoing.user.player?.identity?.inGameName || outgoing.user.fullName,
          playerCode: outgoing.user.player?.playerCode ?? null,
          slotIndex: outgoingSlotIndex,
          slotLabel: outgoingSlotLabel,
        },
        replacement: {
          id: player.userId,
          name: player.identity?.inGameName || player.user.fullName,
          playerCode: player.playerCode,
        },
        fixtureCount,
        confirmedMatchCount,
        liveSavedGameCount,
        pendingOutgoingSubmissionCount: pendingOutgoingSubmissions.length,
      },
      error: null,
    };
  }

  async replace(userId: string, tournamentId: string, registrationId: string, dto: ReplaceTournamentPlayerDto) {
    await this.authorization.assertCanManageTournamentPermission(userId, tournamentId, 'MANAGE_PARTICIPANTS');
    const replacement = await this.prisma.$transactionWithRetry(
      async (tx) => {
        // Recheck authorization and roster inside the serializable transaction.
        await new AuthorizationService(tx as PrismaService).assertCanManageTournamentPermission(
          userId,
          tournamentId,
          'MANAGE_PARTICIPANTS',
        );
        const { entry, resolved, outgoing, outgoingSlotIndex, outgoingSlotLabel, player } =
          await this.selection(tx, tournamentId, registrationId, dto);
        const outgoingUserId = outgoing.userId;
        const outgoingPlayerCode = outgoing.user.player?.playerCode ?? null;

        const pendingOutgoingSubmissions = await this.findPendingSubmissionsForUser(
          tx,
          tournamentId,
          registrationId,
          outgoingUserId,
        );
        if (pendingOutgoingSubmissions.length > 0) {
          throw conflict(
            `This player appears in ${pendingOutgoingSubmissions.length} pending result submission(s). Verify or reject those submission(s) before replacing the player.`,
          );
        }

        await this.freezeConfirmedMatches(tx, tournamentId, registrationId);

        // Normalize all member timestamps to exact deterministic slot steps before
        // swapping the departing member's userId so legacy rows never scramble slots.
        const baseTime = entry.createdAt;
        for (const item of resolved) {
          const targetCreatedAt = memberSlotTimestamp(baseTime, item.slotIndex);
          if (item.member.id === outgoing.id) {
            await tx.tournamentRegistrationMember.update({
              where: { id: item.member.id },
              data: { userId: player.userId, createdAt: targetCreatedAt },
            });
          } else if (item.member.createdAt.getTime() !== targetCreatedAt.getTime()) {
            await tx.tournamentRegistrationMember.update({
              where: { id: item.member.id },
              data: { createdAt: targetCreatedAt },
            });
          }
        }

        // Transfer self-service access when the departing player registered the team,
        // and replace their ID in notificationMemberIds if present.
        const replaceOwner = entry.registeredByUserId === outgoingUserId;
        const nextNotificationMemberIds =
          Array.isArray(entry.notificationMemberIds) && entry.notificationMemberIds.includes(outgoingUserId)
            ? [...new Set(entry.notificationMemberIds.map((id) => (id === outgoingUserId ? player.userId : id)))]
            : null;
        if (replaceOwner || nextNotificationMemberIds) {
          await tx.tournamentRegistration.update({
            where: { id: registrationId },
            data: {
              ...(replaceOwner ? { registeredByUserId: player.userId } : {}),
              ...(nextNotificationMemberIds ? { notificationMemberIds: nextNotificationMemberIds } : {}),
            },
          });
        }

        await tx.auditLog.create({
          data: {
            actorUserId: userId,
            action: 'TOURNAMENT_PLAYER_REPLACED',
            targetType: 'TournamentRegistration',
            targetId: registrationId,
            scopeType: 'TOURNAMENT',
            scopeId: tournamentId,
            beforeData: {
              userId: outgoingUserId,
              playerCode: outgoingPlayerCode,
              registeredByUserId: entry.registeredByUserId,
            },
            afterData: { userId: player.userId, playerCode: player.playerCode },
            metadata: {
              reason: dto.reason?.trim() || 'Player unavailable',
              groupId: entry.groupId,
              entryName: entry.entryName,
              slotIndex: outgoingSlotIndex,
              slotLabel: outgoingSlotLabel,
            },
          },
        });
        return {
          id: player.userId,
          name: player.identity?.inGameName || player.user.fullName,
          playerCode: player.playerCode,
          slotIndex: outgoingSlotIndex,
          slotLabel: outgoingSlotLabel,
        };
      },
      { isolationLevel: 'Serializable', timeout: 15000 },
    );
    return {
      success: true,
      data: {
        replacement,
        message: `Player replaced in ${replacement.slotLabel} (Slot ${replacement.slotIndex + 1}). Completed match stats stay with whoever played them.`,
      },
      error: null,
    };
  }

  async swapSlots(
    userId: string,
    tournamentId: string,
    registrationId: string,
    dto: SwapTournamentSlotsDto,
  ) {
    await this.authorization.assertCanManageTournamentPermission(userId, tournamentId, 'MANAGE_PARTICIPANTS');
    if (dto.firstUserId === dto.secondUserId) {
      throw new BadRequestException('Choose two different teammates to swap slots.');
    }
    const result = await this.prisma.$transactionWithRetry(
      async (tx) => {
        await new AuthorizationService(tx as PrismaService).assertCanManageTournamentPermission(
          userId,
          tournamentId,
          'MANAGE_PARTICIPANTS',
        );
        const { tournament, entry, resolved } = await this.loadEntry(tx, tournamentId, registrationId);
        if (resolved.length < 2) {
          throw conflict('This entry needs at least two players before slots can be swapped.');
        }
        const first = resolved.find((item) => item.member.userId === dto.firstUserId);
        const second = resolved.find((item) => item.member.userId === dto.secondUserId);
        if (!first || !second) {
          throw conflict('Both players must currently belong to this same team entry.');
        }

        await this.freezeConfirmedMatches(tx, tournamentId, registrationId);
        const liveSavedGameCount = await this.countLiveSavedGames(
          tx,
          tournamentId,
          registrationId,
          new Set([first.member.userId, second.member.userId]),
        );

        const baseTime = entry.createdAt;
        for (const item of resolved) {
          let nextSlot = item.slotIndex;
          if (item.member.id === first.member.id) nextSlot = second.slotIndex;
          else if (item.member.id === second.member.id) nextSlot = first.slotIndex;
          const targetCreatedAt = memberSlotTimestamp(baseTime, nextSlot);
          if (item.member.createdAt.getTime() !== targetCreatedAt.getTime()) {
            await tx.tournamentRegistrationMember.update({
              where: { id: item.member.id },
              data: { createdAt: targetCreatedAt },
            });
          }
        }

        const firstNewLabel = squadSlotLabel(second.slotIndex, tournament.mode);
        const secondNewLabel = squadSlotLabel(first.slotIndex, tournament.mode);
        const firstName = first.member.user.player?.identity?.inGameName || first.member.user.fullName;
        const secondName = second.member.user.player?.identity?.inGameName || second.member.user.fullName;

        // Log a distinct audit action so duoReplacementAliases never sees a synthetic
        // replacement cycle when two active teammates simply exchange category/slot order.
        await tx.auditLog.create({
          data: {
            actorUserId: userId,
            action: 'TOURNAMENT_SQUAD_SLOTS_SWAPPED',
            targetType: 'TournamentRegistration',
            targetId: registrationId,
            scopeType: 'TOURNAMENT',
            scopeId: tournamentId,
            beforeData: {
              [first.member.userId]: first.slotIndex,
              [second.member.userId]: second.slotIndex,
            },
            afterData: {
              [first.member.userId]: second.slotIndex,
              [second.member.userId]: first.slotIndex,
            },
            metadata: {
              reason: dto.reason?.trim() || 'Teammate slot swap',
              entryName: entry.entryName,
            },
          },
        });

        return {
          liveSavedGameCount,
          message:
            liveSavedGameCount > 0
              ? `Swapped ${firstName} → ${firstNewLabel} and ${secondName} → ${secondNewLabel}. Upcoming matches follow the new slots; ${liveSavedGameCount} already-saved game(s) and all completed stats stay with the players who played them.`
              : `Swapped ${firstName} → ${firstNewLabel} and ${secondName} → ${secondNewLabel}. Upcoming matches follow the new slots; completed match stats stay unchanged.`,
        };
      },
      { isolationLevel: 'Serializable', timeout: 15000 },
    );

    return {
      success: true,
      data: result,
      error: null,
    };
  }
}
