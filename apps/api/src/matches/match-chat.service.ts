import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AuthorizationService } from '../security/authorization.service.js';
import { MatchRealtimeService } from './match-realtime.service.js';
import type { ReportMatchChatDto, SendMatchChatDto } from './dto/match-chat.dto.js';
import {
  compactPrestige,
  computePlayerPrestigeBatch,
  type CompactPrestige,
} from '../experience/prestige-policy.js';

const RATE_WINDOW_MS = 30_000;
const RATE_MAX_MESSAGES = 10;
const NOTIFY_BUCKET_MS = 120_000;

function sanitizeMessageBody(raw: string): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) {
    throw new BadRequestException('Message cannot be empty.');
  }
  if (cleaned.length > 400) {
    throw new BadRequestException('Message must be 400 characters or fewer.');
  }
  return cleaned;
}

function displayNameOf(user: {
  fullName: string;
  player?: { identity?: { inGameName: string | null } | null } | null;
}) {
  return user.player?.identity?.inGameName?.trim() || user.fullName;
}

@Injectable()
export class MatchChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: MatchRealtimeService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly authorization?: AuthorizationService,
  ) {}

  private async loadPrestigeMap(userIds: string[]): Promise<Map<string, CompactPrestige | null>> {
    const result = new Map<string, CompactPrestige | null>();
    if (!userIds.length) return result;
    try {
      const batch = await computePlayerPrestigeBatch(this.prisma, userIds);
      for (const [id, prestige] of batch) {
        result.set(id, compactPrestige(prestige));
      }
    } catch {
      return new Map<string, CompactPrestige | null>();
    }
    return result;
  }

  private async resolveChatAccess(userId: string, matchId: string) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: {
        id: true,
        status: true,
        tournamentId: true,
        tournament: {
          select: {
            id: true,
            name: true,
            leagueId: true,
            league: { select: { creatorUserId: true } },
          },
        },
        fixture: {
          select: {
            homeRegistration: { select: { entryName: true, members: { select: { userId: true } } } },
            awayRegistration: { select: { entryName: true, members: { select: { userId: true } } } },
          },
        },
      },
    });
    if (!match) {
      throw new NotFoundException('Match could not be found.');
    }

    const homeIds = match.fixture.homeRegistration?.members.map((m) => m.userId) ?? [];
    const awayIds = match.fixture.awayRegistration?.members.map((m) => m.userId) ?? [];
    const isHome = homeIds.includes(userId);
    const isAway = awayIds.includes(userId);

    let isAdmin = false;
    if (this.authorization) {
      if (await this.authorization.isSuperAdmin(userId)) {
        isAdmin = true;
      } else {
        const [canManage, canVerify] = await Promise.all([
          this.authorization.canManageTournament(userId, match.tournamentId),
          this.authorization.canVerifyResult(userId, matchId),
        ]);
        isAdmin = canManage || canVerify;
      }
    } else {
      const [user, leagueAdmin, tournamentAdmin] = await Promise.all([
        this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
        this.prisma.leagueAdmin.findUnique({
          where: { leagueId_userId: { leagueId: match.tournament.leagueId, userId } },
          select: { id: true },
        }),
        this.prisma.tournamentAdmin.findUnique({
          where: { tournamentId_userId: { tournamentId: match.tournamentId, userId } },
          select: { id: true },
        }),
      ]);

      if (user?.role === 'SUPER_ADMIN') {
        isAdmin = true;
      } else {
        let isEventCup = false;
        if (typeof this.prisma.eventCampaign?.findUnique === 'function') {
          try {
            isEventCup = Boolean(
              await this.prisma.eventCampaign.findUnique({
                where: { tournamentId: match.tournamentId },
                select: { id: true },
              }),
            );
          } catch (error) {
            const record = error as { code?: unknown; meta?: { code?: unknown } } | null;
            if (record?.code !== 'P2021' && record?.meta?.code !== '42P01') throw error;
          }
        }
        isAdmin =
          !isEventCup &&
          (match.tournament.league.creatorUserId === userId ||
            Boolean(leagueAdmin) ||
            Boolean(tournamentAdmin));
      }
    }

    if (!isHome && !isAway && !isAdmin) {
      throw new ForbiddenException('Match chat is private to the playing sides and match admins.');
    }

    const side: 'HOME' | 'AWAY' | 'ADMIN' = isHome ? 'HOME' : isAway ? 'AWAY' : 'ADMIN';
    return { match, homeIds, awayIds, side, isAdmin };
  }

  async listMessages(userId: string, matchId: string) {
    const access = await this.resolveChatAccess(userId, matchId);
    const [mutes, rows] = await Promise.all([
      this.prisma.arenaPlayerMute.findMany({
        where: { userId },
        select: { mutedUserId: true },
      }),
      this.prisma.matchChatMessage.findMany({
        where: { matchId, deletedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 80,
        select: {
          id: true,
          senderUserId: true,
          senderSide: true,
          body: true,
          reportedAt: true,
          createdAt: true,
          sender: {
            select: {
              id: true,
              fullName: true,
              rewardWallet: { select: { chatFlair: true } },
              player: { select: { identity: { select: { inGameName: true } } } },
            },
          },
        },
      }),
    ]);

    const mutedIds = new Set(mutes.map((m) => m.mutedUserId));
    const visibleRows = rows
      .filter((row) => !mutedIds.has(row.senderUserId))
      .reverse();
    const prestigeMap = await this.loadPrestigeMap(visibleRows.map((row) => row.senderUserId));
    const messages = visibleRows.map((row) => ({
      id: row.id,
      senderUserId: row.senderUserId,
      senderName: displayNameOf(row.sender),
      senderChatFlair: row.sender.rewardWallet?.chatFlair ?? null,
      senderPrestige: prestigeMap.get(row.senderUserId) ?? null,
      senderSide: row.senderSide as 'HOME' | 'AWAY' | 'ADMIN',
      body: row.body,
      createdAt: row.createdAt,
      reported: Boolean(row.reportedAt),
      canDelete: row.senderUserId === userId || access.isAdmin,
      canReport: row.senderUserId !== userId,
    }));

    return {
      success: true,
      data: {
        myUserId: userId,
        mySide: access.side,
        isAdmin: access.isAdmin,
        canSend: access.match.status !== 'CANCELLED',
        messages,
      },
      error: null,
    };
  }

  async sendMessage(userId: string, matchId: string, dto: SendMatchChatDto) {
    const access = await this.resolveChatAccess(userId, matchId);
    if (access.match.status === 'CANCELLED') {
      throw new ForbiddenException('Chat is closed for cancelled matches.');
    }
    const body = sanitizeMessageBody(dto.body);

    const recentCount = await this.prisma.matchChatMessage.count({
      where: {
        matchId,
        senderUserId: userId,
        createdAt: { gte: new Date(Date.now() - RATE_WINDOW_MS) },
      },
    });
    if (recentCount >= RATE_MAX_MESSAGES) {
      throw new HttpException('Slow down — please wait a few seconds before sending more messages.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const created = await this.prisma.matchChatMessage.create({
      data: {
        matchId,
        senderUserId: userId,
        senderSide: access.side,
        body,
      },
      select: {
        id: true,
        senderUserId: true,
        senderSide: true,
        body: true,
        createdAt: true,
        sender: {
          select: {
            id: true,
            fullName: true,
            rewardWallet: { select: { chatFlair: true } },
            player: { select: { identity: { select: { inGameName: true } } } },
          },
        },
      },
    });

    const senderName = displayNameOf(created.sender);
    const prestigeMap = await this.loadPrestigeMap([created.senderUserId]);
    this.realtime.publish(matchId, 'chat_message', {
      messageId: created.id,
      senderSide: created.senderSide,
    });

    // Best-effort throttled alert to the opposing side (max 1 alert / 2 minutes per match).
    const targets = new Set<string>();
    if (access.side === 'HOME') {
      for (const id of access.awayIds) targets.add(id);
    } else if (access.side === 'AWAY') {
      for (const id of access.homeIds) targets.add(id);
    } else {
      for (const id of [...access.homeIds, ...access.awayIds]) targets.add(id);
    }
    targets.delete(userId);
    if (targets.size > 0 && typeof this.prisma.arenaPlayerMute?.findMany === 'function') {
      const muters = await this.prisma.arenaPlayerMute.findMany({
        where: { userId: { in: [...targets] }, mutedUserId: userId },
        select: { userId: true },
      });
      for (const muter of muters) {
        if (muter.userId) targets.delete(muter.userId);
      }
    }
    const bucket = Math.floor(Date.now() / NOTIFY_BUCKET_MS);
    const preview = body.length > 90 ? `${body.slice(0, 87)}...` : body;
    void Promise.allSettled(
      [...targets].map((targetId) =>
        this.notifications.createForUser(targetId, {
          type: 'MATCH_REMINDER',
          title: `Match chat · ${senderName}`,
          message: preview,
          href: `/matches/${matchId}`,
          entityType: 'MatchChatMessage',
          entityId: created.id,
          dedupeKey: `match-chat:${matchId}:${bucket}`,
          eventAt: created.createdAt,
        }),
      ),
    );

    return {
      success: true,
      data: {
        message: {
          id: created.id,
          senderUserId: created.senderUserId,
          senderName,
          senderChatFlair: created.sender.rewardWallet?.chatFlair ?? null,
          senderPrestige: prestigeMap.get(created.senderUserId) ?? null,
          senderSide: created.senderSide as 'HOME' | 'AWAY' | 'ADMIN',
          body: created.body,
          createdAt: created.createdAt,
          reported: false,
          canDelete: true,
          canReport: false,
        },
      },
      error: null,
    };
  }

  async deleteMessage(userId: string, matchId: string, messageId: string) {
    const access = await this.resolveChatAccess(userId, matchId);
    const existing = await this.prisma.matchChatMessage.findFirst({
      where: { id: messageId, matchId, deletedAt: null },
      select: { id: true, senderUserId: true },
    });
    if (!existing) throw new NotFoundException('Message not found.');
    if (existing.senderUserId !== userId && !access.isAdmin) {
      throw new ForbiddenException('You can only delete your own messages.');
    }

    await this.prisma.matchChatMessage.update({
      where: { id: messageId },
      data: { deletedAt: new Date(), deletedByUserId: userId },
    });
    this.realtime.publish(matchId, 'chat_message_deleted', { messageId });
    return { success: true, data: { deleted: true, id: messageId }, error: null };
  }

  async reportMessage(userId: string, matchId: string, messageId: string, dto: ReportMatchChatDto) {
    const access = await this.resolveChatAccess(userId, matchId);
    const existing = await this.prisma.matchChatMessage.findFirst({
      where: { id: messageId, matchId, deletedAt: null },
      select: { id: true, senderUserId: true },
    });
    if (!existing) throw new NotFoundException('Message not found.');
    if (existing.senderUserId === userId) {
      throw new BadRequestException('You cannot report your own message.');
    }
    const reason = dto.reason?.trim().slice(0, 240) || 'Flagged in Match Room Chat';
    await this.prisma.$transaction([
      this.prisma.matchChatMessage.update({
        where: { id: messageId },
        data: { reportedAt: new Date(), reportedByUserId: userId, reportReason: reason },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: userId,
          action: 'MATCH_CHAT_MESSAGE_REPORTED',
          targetType: 'MatchChatMessage',
          targetId: messageId,
          scopeType: 'LEAGUE',
          scopeId: access.match.tournament.leagueId,
          metadata: { matchId, senderUserId: existing.senderUserId, reason },
        },
      }),
    ]);
    return { success: true, data: { reported: true, id: messageId }, error: null };
  }
}
