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
import { ChatRealtimeService } from '../messages/chat-realtime.service.js';
import {
  CHAT_NOTIFY_BUCKET_MS,
  CHAT_RATE_MAX_MESSAGES,
  CHAT_RATE_WINDOW_MS,
  CHAT_UUID_RE,
  chatDisplayNameOf,
  sanitizeChatBody,
  type ReportChatMessageDto,
  type SendChatMessageDto,
} from '../messages/chat-utils.js';
import {
  compactPrestige,
  computePlayerPrestigeBatch,
  type CompactPrestige,
} from '../experience/prestige-policy.js';

@Injectable()
export class LeagueChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly realtime?: ChatRealtimeService,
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

  async assertAccess(userId: string, leagueId: string) {
    return this.resolveAccess(userId, leagueId);
  }

  private async resolveAccess(userId: string, leagueId: string) {
    if (!CHAT_UUID_RE.test(leagueId)) {
      throw new NotFoundException('League not found.');
    }
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      select: { id: true, name: true, creatorUserId: true },
    });
    if (!league) {
      throw new NotFoundException('League not found.');
    }

    const [member, isAdmin] = await Promise.all([
      this.prisma.leagueMember.findUnique({
        where: { leagueId_userId: { leagueId, userId } },
        select: { id: true },
      }),
      this.authorization.isLeagueAdmin(userId, leagueId),
    ]);
    if (!member && !isAdmin) {
      throw new ForbiddenException({
        code: 'LEAGUE_MEMBERSHIP_REQUIRED',
        message: 'League group chat is private to active league members and admins.',
      });
    }
    return { league, isAdmin };
  }

  async listMessages(userId: string, leagueId: string) {
    const access = await this.resolveAccess(userId, leagueId);
    const [mutes, rows] = await Promise.all([
      this.prisma.arenaPlayerMute.findMany({
        where: { userId },
        select: { mutedUserId: true },
      }),
      this.prisma.leagueChatMessage.findMany({
        where: { leagueId, deletedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 100,
        select: {
          id: true,
          senderUserId: true,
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
      senderName: chatDisplayNameOf(row.sender),
      senderChatFlair: row.sender.rewardWallet?.chatFlair ?? null,
      senderPrestige: prestigeMap.get(row.senderUserId) ?? null,
      body: row.body,
      createdAt: row.createdAt,
      reported: Boolean(row.reportedAt),
      canDelete: row.senderUserId === userId || access.isAdmin,
      canReport: row.senderUserId !== userId,
    }));

    return {
      success: true,
      data: {
        leagueId: access.league.id,
        leagueName: access.league.name,
        myUserId: userId,
        isAdmin: access.isAdmin,
        messages,
      },
      error: null,
    };
  }

  async sendMessage(userId: string, leagueId: string, dto: SendChatMessageDto) {
    const access = await this.resolveAccess(userId, leagueId);
    const body = sanitizeChatBody(dto.body);

    const recentCount = await this.prisma.leagueChatMessage.count({
      where: {
        leagueId,
        senderUserId: userId,
        createdAt: { gte: new Date(Date.now() - CHAT_RATE_WINDOW_MS) },
      },
    });
    if (recentCount >= CHAT_RATE_MAX_MESSAGES) {
      throw new HttpException(
        'Slow down — please wait a few seconds before sending more messages.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const created = await this.prisma.leagueChatMessage.create({
      data: { leagueId, senderUserId: userId, body },
      select: {
        id: true,
        senderUserId: true,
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

    const senderName = chatDisplayNameOf(created.sender);
    const prestigeMap = await this.loadPrestigeMap([created.senderUserId]);
    this.realtime?.publish(`league:${leagueId}`, 'league_chat_message', {
      messageId: created.id,
      senderUserId: created.senderUserId,
    });
    const bucket = Math.floor(Date.now() / CHAT_NOTIFY_BUCKET_MS);
    const preview = body.length > 90 ? `${body.slice(0, 87)}...` : body;
    void (async () => {
      const batchSize = 100;
      let cursorId: string | undefined;
      for (;;) {
        const members = await this.prisma.leagueMember.findMany({
          where: { leagueId, userId: { not: userId } },
          orderBy: { id: 'asc' },
          take: batchSize,
          ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
          select: { id: true, userId: true },
        });
        if (members.length === 0) break;
        const mutedBy = new Set<string>();
        if (typeof this.prisma.arenaPlayerMute?.findMany === 'function') {
          const muters = await this.prisma.arenaPlayerMute.findMany({
            where: {
              userId: { in: members.map((m) => m.userId) },
              mutedUserId: userId,
            },
            select: { userId: true },
          });
          for (const muter of muters) {
            if (muter.userId) mutedBy.add(muter.userId);
          }
        }
        const recipients = members.filter((m) => !mutedBy.has(m.userId));
        await Promise.allSettled(
          recipients.map((m) =>
            this.notifications.createForUser(m.userId, {
              type: 'MATCH_REMINDER',
              title: `${access.league.name} · ${senderName}`,
              message: preview,
              href: `/leagues/${leagueId}/chat`,
              entityType: 'League',
              entityId: leagueId,
              dedupeKey: `league-chat:${leagueId}:${bucket}`,
              eventAt: created.createdAt,
            }),
          ),
        );
        if (members.length < batchSize) break;
        const nextCursorId = members[members.length - 1]?.id;
        if (!nextCursorId || nextCursorId === cursorId) break;
        cursorId = nextCursorId;
      }
    })().catch(() => {});

    return {
      success: true,
      data: {
        message: {
          id: created.id,
          senderUserId: created.senderUserId,
          senderName,
          senderChatFlair: created.sender.rewardWallet?.chatFlair ?? null,
          senderPrestige: prestigeMap.get(created.senderUserId) ?? null,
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

  async deleteMessage(userId: string, leagueId: string, messageId: string) {
    const access = await this.resolveAccess(userId, leagueId);
    if (!CHAT_UUID_RE.test(messageId)) {
      throw new NotFoundException('Message not found.');
    }
    const existing = await this.prisma.leagueChatMessage.findFirst({
      where: { id: messageId, leagueId, deletedAt: null },
      select: { id: true, senderUserId: true },
    });
    if (!existing) throw new NotFoundException('Message not found.');
    if (existing.senderUserId !== userId && !access.isAdmin) {
      throw new ForbiddenException('You can only delete your own messages.');
    }

    await this.prisma.leagueChatMessage.update({
      where: { id: messageId },
      data: { deletedAt: new Date(), deletedByUserId: userId },
    });
    this.realtime?.publish(`league:${leagueId}`, 'league_chat_deleted', { messageId });
    return { success: true, data: { deleted: true, id: messageId }, error: null };
  }

  async reportMessage(
    userId: string,
    leagueId: string,
    messageId: string,
    dto: ReportChatMessageDto,
  ) {
    await this.resolveAccess(userId, leagueId);
    if (!CHAT_UUID_RE.test(messageId)) {
      throw new NotFoundException('Message not found.');
    }
    const existing = await this.prisma.leagueChatMessage.findFirst({
      where: { id: messageId, leagueId, deletedAt: null },
      select: { id: true, senderUserId: true },
    });
    if (!existing) throw new NotFoundException('Message not found.');
    if (existing.senderUserId === userId) {
      throw new BadRequestException('You cannot report your own message.');
    }
    const reason = dto.reason?.trim().slice(0, 240) || 'Flagged in League Group Chat';
    await this.prisma.$transaction([
      this.prisma.leagueChatMessage.update({
        where: { id: messageId },
        data: { reportedAt: new Date(), reportedByUserId: userId, reportReason: reason },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: userId,
          action: 'LEAGUE_CHAT_MESSAGE_REPORTED',
          targetType: 'LeagueChatMessage',
          targetId: messageId,
          scopeType: 'LEAGUE',
          scopeId: leagueId,
          metadata: { leagueId, senderUserId: existing.senderUserId, reason },
        },
      }),
    ]);
    return { success: true, data: { reported: true, id: messageId }, error: null };
  }
}
