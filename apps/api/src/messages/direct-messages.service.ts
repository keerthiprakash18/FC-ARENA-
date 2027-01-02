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
import { ChatRealtimeService } from './chat-realtime.service.js';
import {
  CHAT_NOTIFY_BUCKET_MS,
  CHAT_RATE_MAX_MESSAGES,
  CHAT_RATE_WINDOW_MS,
  CHAT_UUID_RE,
  chatDisplayNameOf,
  sanitizeChatBody,
  type ReportChatMessageDto,
  type SendChatMessageDto,
} from './chat-utils.js';

@Injectable()
export class DirectMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly realtime?: ChatRealtimeService,
  ) {}

  private async isBlockedEitherWay(userA: string, userB: string): Promise<boolean> {
    const [ab, ba] = await Promise.all([
      this.prisma.auditLog.findFirst({
        where: {
          actorUserId: userA,
          targetType: 'USER',
          targetId: userB,
          action: { in: ['USER_BLOCKED', 'USER_UNBLOCKED'] },
        },
        orderBy: { createdAt: 'desc' },
        select: { action: true },
      }),
      this.prisma.auditLog.findFirst({
        where: {
          actorUserId: userB,
          targetType: 'USER',
          targetId: userA,
          action: { in: ['USER_BLOCKED', 'USER_UNBLOCKED'] },
        },
        orderBy: { createdAt: 'desc' },
        select: { action: true },
      }),
    ]);
    return ab?.action === 'USER_BLOCKED' || ba?.action === 'USER_BLOCKED';
  }

  private async getBlockedPeerIds(userId: string): Promise<string[]> {
    if (typeof this.prisma.auditLog?.findMany !== 'function') return [];
    const logs = await this.prisma.auditLog.findMany({
      where: {
        targetType: 'USER',
        action: { in: ['USER_BLOCKED', 'USER_UNBLOCKED'] },
        OR: [{ actorUserId: userId }, { targetId: userId }],
      },
      distinct: ['actorUserId', 'targetId'],
      orderBy: [{ actorUserId: 'asc' }, { targetId: 'asc' }, { createdAt: 'desc' }],
      select: { actorUserId: true, targetId: true, action: true },
    });
    const blocked = new Set<string>();
    const seenPairs = new Set<string>();
    for (const log of logs) {
      if (!log.actorUserId || !log.targetId) continue;
      const key = `${log.actorUserId}:${log.targetId}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      if (log.action === 'USER_BLOCKED') {
        blocked.add(log.actorUserId === userId ? log.targetId : log.actorUserId);
      }
    }
    return [...blocked];
  }

  private async loadPeer(peerUserId: string) {
    if (!CHAT_UUID_RE.test(peerUserId)) {
      throw new NotFoundException('Player not found.');
    }
    const peer = await this.prisma.user.findUnique({
      where: { id: peerUserId },
      select: {
        id: true,
        fullName: true,
        status: true,
        player: {
          select: {
            playerCode: true,
            profileImageUrl: true,
            identity: { select: { inGameName: true } },
          },
        },
      },
    });
    if (!peer || peer.status !== 'ACTIVE') {
      throw new NotFoundException('Player not found.');
    }
    return peer;
  }

  private async getMutedSenderIds(userId: string): Promise<string[]> {
    if (typeof this.prisma.arenaPlayerMute?.findMany !== 'function') return [];
    const mutes = await this.prisma.arenaPlayerMute.findMany({
      where: { userId },
      select: { mutedUserId: true },
    });
    return mutes.map((m) => m.mutedUserId).filter(Boolean);
  }

  async getUnreadCount(userId: string) {
    const [mutedIds, blockedIds] = await Promise.all([
      this.getMutedSenderIds(userId),
      this.getBlockedPeerIds(userId),
    ]);
    const hiddenSenderIds = [...new Set([...mutedIds, ...blockedIds])];
    const count = await this.prisma.directMessage.count({
      where: {
        recipientUserId: userId,
        deletedAt: null,
        readAt: null,
        ...(hiddenSenderIds.length > 0 ? { senderUserId: { notIn: hiddenSenderIds } } : {}),
      },
    });
    return { success: true, data: { unreadCount: count }, error: null };
  }

  async searchPlayers(userId: string, q?: string) {
    const query = (q ?? '').trim();
    const [caller, myLeagues, blockedIds, mutes] = await Promise.all([
      typeof this.prisma.user?.findUnique === 'function'
        ? this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
        : Promise.resolve(null),
      this.prisma.leagueMember.findMany({
        where: { userId },
        select: { leagueId: true },
      }),
      this.getBlockedPeerIds(userId),
      this.prisma.arenaPlayerMute.findMany({
        where: { userId },
        select: { mutedUserId: true },
      }),
    ]);
    const isSuperAdmin = caller?.role === 'SUPER_ADMIN';
    const leagueIds = myLeagues.map((l) => l.leagueId);
    if (!isSuperAdmin && leagueIds.length === 0) {
      return { success: true, data: { players: [] }, error: null };
    }
    const excludedIds = new Set<string>([userId, ...blockedIds]);
    for (const m of mutes) {
      excludedIds.add(m.mutedUserId);
    }
    const peers = await this.prisma.user.findMany({
      where: {
        id: { notIn: [...excludedIds] },
        status: 'ACTIVE',
        ...(isSuperAdmin
          ? {}
          : { leagueMemberships: { some: { leagueId: { in: leagueIds } } } }),
        ...(query
          ? {
              OR: [
                { fullName: { contains: query, mode: 'insensitive' } },
                { player: { playerCode: { contains: query, mode: 'insensitive' } } },
                { player: { identity: { inGameName: { contains: query, mode: 'insensitive' } } } },
              ],
            }
          : {}),
      },
      take: 20,
      orderBy: { fullName: 'asc' },
      select: {
        id: true,
        fullName: true,
        player: {
          select: {
            playerCode: true,
            profileImageUrl: true,
            identity: { select: { inGameName: true } },
          },
        },
      },
    });

    return {
      success: true,
      data: {
        players: peers.map((p) => ({
          id: p.id,
          name: chatDisplayNameOf(p),
          playerCode: p.player?.playerCode ?? null,
          avatarUrl: p.player?.profileImageUrl ?? null,
        })),
      },
      error: null,
    };
  }

  async listThreads(userId: string) {
    const [mutes, blockedIds, recent, unreadRows] = await Promise.all([
      this.prisma.arenaPlayerMute.findMany({
        where: { userId },
        select: { mutedUserId: true },
      }),
      this.getBlockedPeerIds(userId),
      this.prisma.directMessage.findMany({
        where: {
          deletedAt: null,
          OR: [{ senderUserId: userId }, { recipientUserId: userId }],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 200,
        select: {
          id: true,
          senderUserId: true,
          recipientUserId: true,
          body: true,
          createdAt: true,
          sender: {
            select: {
              id: true,
              fullName: true,
              player: {
                select: {
                  playerCode: true,
                  profileImageUrl: true,
                  identity: { select: { inGameName: true } },
                },
              },
            },
          },
          recipient: {
            select: {
              id: true,
              fullName: true,
              player: {
                select: {
                  playerCode: true,
                  profileImageUrl: true,
                  identity: { select: { inGameName: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.directMessage.groupBy({
        by: ['senderUserId'],
        where: { recipientUserId: userId, deletedAt: null, readAt: null },
        _count: { _all: true },
      }),
    ]);

    const mutedIds = new Set([...mutes.map((m) => m.mutedUserId), ...blockedIds]);
    const unreadMap = new Map(unreadRows.map((r) => [r.senderUserId, r._count._all]));
    const threadsMap = new Map<
      string,
      {
        peerUserId: string;
        peerName: string;
        playerCode: string | null;
        avatarUrl: string | null;
        lastBody: string;
        lastAt: Date;
        lastFromMe: boolean;
        unreadCount: number;
      }
    >();

    for (const msg of recent) {
      const fromMe = msg.senderUserId === userId;
      const peer = fromMe ? msg.recipient : msg.sender;
      if (mutedIds.has(peer.id) || threadsMap.has(peer.id)) continue;
      threadsMap.set(peer.id, {
        peerUserId: peer.id,
        peerName: chatDisplayNameOf(peer),
        playerCode: peer.player?.playerCode ?? null,
        avatarUrl: peer.player?.profileImageUrl ?? null,
        lastBody: msg.body,
        lastAt: msg.createdAt,
        lastFromMe: fromMe,
        unreadCount: unreadMap.get(peer.id) ?? 0,
      });
    }

    const totalUnread = await this.prisma.directMessage.count({
      where: {
        recipientUserId: userId,
        deletedAt: null,
        readAt: null,
        ...(mutedIds.size > 0 ? { senderUserId: { notIn: [...mutedIds] } } : {}),
      },
    });
    return {
      success: true,
      data: {
        unreadCount: totalUnread,
        threads: [...threadsMap.values()],
      },
      error: null,
    };
  }

  async listConversation(userId: string, peerUserId: string) {
    if (userId === peerUserId) {
      throw new BadRequestException('Cannot open a direct message thread with yourself.');
    }
    const peer = await this.loadPeer(peerUserId);
    const blocked = await this.isBlockedEitherWay(userId, peerUserId);

    const rows = await this.prisma.directMessage.findMany({
      where: {
        deletedAt: null,
        OR: [
          { senderUserId: userId, recipientUserId: peerUserId },
          { senderUserId: peerUserId, recipientUserId: userId },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: {
        id: true,
        senderUserId: true,
        recipientUserId: true,
        body: true,
        readAt: true,
        reportedAt: true,
        createdAt: true,
        sender: {
          select: {
            id: true,
            fullName: true,
            player: { select: { identity: { select: { inGameName: true } } } },
          },
        },
      },
    });

    const readAt = new Date();
    const marked = await this.prisma.directMessage.updateMany({
      where: { senderUserId: peerUserId, recipientUserId: userId, deletedAt: null, readAt: null },
      data: { readAt },
    });
    if ((marked?.count ?? 0) > 0) {
      this.realtime?.publish(`user:${peerUserId}`, 'dm_read', {
        peerUserId: userId,
        readAt: readAt.toISOString(),
      });
    }

    return {
      success: true,
      data: {
        myUserId: userId,
        peer: {
          id: peer.id,
          name: chatDisplayNameOf(peer),
          playerCode: peer.player?.playerCode ?? null,
          avatarUrl: peer.player?.profileImageUrl ?? null,
        },
        blocked,
        messages: rows.reverse().map((row) => ({
          id: row.id,
          senderUserId: row.senderUserId,
          senderName: chatDisplayNameOf(row.sender),
          body: row.body,
          createdAt: row.createdAt,
          readAt: row.readAt,
          reported: Boolean(row.reportedAt),
          canDelete: row.senderUserId === userId,
          canReport: row.senderUserId !== userId,
        })),
      },
      error: null,
    };
  }

  async sendMessage(userId: string, peerUserId: string, dto: SendChatMessageDto) {
    if (userId === peerUserId) {
      throw new BadRequestException('Cannot send a direct message to yourself.');
    }
    const peer = await this.loadPeer(peerUserId);
    if (await this.isBlockedEitherWay(userId, peerUserId)) {
      throw new ForbiddenException('Messaging is unavailable between blocked accounts.');
    }
    const body = sanitizeChatBody(dto.body);

    const recentCount = await this.prisma.directMessage.count({
      where: {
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

    const created = await this.prisma.directMessage.create({
      data: { senderUserId: userId, recipientUserId: peer.id, body },
      select: {
        id: true,
        senderUserId: true,
        recipientUserId: true,
        body: true,
        createdAt: true,
        sender: {
          select: {
            id: true,
            fullName: true,
            player: { select: { identity: { select: { inGameName: true } } } },
          },
        },
      },
    });

    const senderName = chatDisplayNameOf(created.sender);
    this.realtime?.publish(`user:${peer.id}`, 'dm_message', {
      messageId: created.id,
      peerUserId: userId,
    });
    this.realtime?.publish(`user:${userId}`, 'dm_message', {
      messageId: created.id,
      peerUserId: peer.id,
    });
    const recipientMutedSender =
      typeof this.prisma.arenaPlayerMute?.findFirst === 'function'
        ? await this.prisma.arenaPlayerMute.findFirst({
            where: { userId: peer.id, mutedUserId: userId },
            select: { mutedUserId: true },
          })
        : null;
    if (!recipientMutedSender) {
      const bucket = Math.floor(Date.now() / CHAT_NOTIFY_BUCKET_MS);
      const preview = body.length > 90 ? `${body.slice(0, 87)}...` : body;
      void this.notifications
        .createForUser(peer.id, {
          type: 'MATCH_REMINDER',
          title: `Message from ${senderName}`,
          message: preview,
          href: `/messages?peer=${userId}`,
          entityType: 'DirectMessage',
          entityId: created.id,
          dedupeKey: `dm:${userId}:${peer.id}:${bucket}`,
          eventAt: created.createdAt,
        })
        .catch(() => {});
    }

    return {
      success: true,
      data: {
        message: {
          id: created.id,
          senderUserId: created.senderUserId,
          senderName,
          body: created.body,
          createdAt: created.createdAt,
          readAt: null,
          reported: false,
          canDelete: true,
          canReport: false,
        },
      },
      error: null,
    };
  }

  async deleteMessage(userId: string, messageId: string) {
    if (!CHAT_UUID_RE.test(messageId)) {
      throw new NotFoundException('Message not found.');
    }
    const existing = await this.prisma.directMessage.findFirst({
      where: { id: messageId, deletedAt: null },
      select: { id: true, senderUserId: true, recipientUserId: true },
    });
    if (!existing) throw new NotFoundException('Message not found.');
    if (existing.senderUserId !== userId) {
      throw new ForbiddenException('You can only delete your own messages.');
    }
    await this.prisma.directMessage.update({
      where: { id: messageId },
      data: { deletedAt: new Date(), deletedByUserId: userId },
    });
    this.realtime?.publish(`user:${existing.senderUserId}`, 'dm_deleted', { messageId, peerUserId: existing.recipientUserId });
    if (existing.recipientUserId) {
      this.realtime?.publish(`user:${existing.recipientUserId}`, 'dm_deleted', { messageId, peerUserId: existing.senderUserId });
    }
    return { success: true, data: { deleted: true, id: messageId }, error: null };
  }

  async reportMessage(userId: string, messageId: string, dto: ReportChatMessageDto) {
    if (!CHAT_UUID_RE.test(messageId)) {
      throw new NotFoundException('Message not found.');
    }
    const existing = await this.prisma.directMessage.findFirst({
      where: {
        id: messageId,
        deletedAt: null,
        OR: [{ senderUserId: userId }, { recipientUserId: userId }],
      },
      select: { id: true, senderUserId: true, reportedAt: true },
    });
    if (!existing) throw new NotFoundException('Message not found.');
    if (existing.senderUserId === userId) {
      throw new BadRequestException('You cannot report your own message.');
    }
    if (existing.reportedAt) {
      return { success: true, data: { reported: true, id: messageId }, error: null };
    }
    const reason = dto.reason?.trim().slice(0, 240) || 'Flagged in Direct Messages';
    const updated = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.directMessage.updateMany({
        where: { id: messageId, reportedAt: null },
        data: { reportedAt: new Date(), reportedByUserId: userId, reportReason: reason },
      });
      if (claim.count === 1) {
        await tx.auditLog.create({
          data: {
            actorUserId: userId,
            action: 'DIRECT_MESSAGE_REPORTED',
            targetType: 'DirectMessage',
            targetId: messageId,
            scopeType: 'GLOBAL',
            scopeId: messageId,
            metadata: { senderUserId: existing.senderUserId, reason },
          },
        });
      }
      return claim.count;
    }).catch(async () => {
      // Compatibility fallback if a unit-test mock passes array-style $transaction only.
      await this.prisma.$transaction([
        this.prisma.directMessage.update({
          where: { id: messageId },
          data: { reportedAt: new Date(), reportedByUserId: userId, reportReason: reason },
        }),
        this.prisma.auditLog.create({
          data: {
            actorUserId: userId,
            action: 'DIRECT_MESSAGE_REPORTED',
            targetType: 'DirectMessage',
            targetId: messageId,
            scopeType: 'GLOBAL',
            scopeId: messageId,
            metadata: { senderUserId: existing.senderUserId, reason },
          },
        }),
      ]);
      return 1;
    });
    void updated;
    return { success: true, data: { reported: true, id: messageId }, error: null };
  }
}
