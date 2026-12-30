import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import { AnnouncementAudienceService, announcementNotificationsEnabled } from '../notifications/announcement-audience.service.js';
import type { CreateAnnouncementDto } from './dto/create-announcement.dto.js';
import type { ListAnnouncementsDto } from './dto/list-announcements.dto.js';
import type { CreateSupportTicketDto } from './dto/create-support-ticket.dto.js';
import type { CreateTicketMessageDto } from './dto/create-ticket-message.dto.js';
import type { UpdateSupportTicketDto } from './dto/update-support-ticket.dto.js';

const userSelect = { id: true, fullName: true } as const;

@Injectable()
export class AnnouncementsSupportService {
  constructor(private readonly prisma: PrismaService, private readonly audience: AnnouncementAudienceService) {}

  async listAnnouncements(userId: string, query: ListAnnouncementsDto = {}) {
    const { publishTargets, visibility } = await this.audience.context(userId);
    const announcements = await this.prisma.announcement.findMany({
      where: { AND: [visibility, { status: { in: ['PUBLISHED', 'PUBLISHED_SCOPED'] },
        ...(query.leagueId ? { leagueId: query.leagueId } : {}),
        ...(query.tournamentId ? { tournamentId: query.tournamentId } : {}),
        ...(query.announcementId ? { id: query.announcementId } : {}),
      }] },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], take: 100,
      include: this.announcementInclude,
    });
    return { success: true, data: { announcements, publishTargets, canPublish: publishTargets.length > 0 }, error: null };
  }

  async createAnnouncement(userId: string, dto: CreateAnnouncementDto) {
    const scope = await this.audience.resolvePublisherScope(userId, dto);
    const id = dto.requestId ?? randomUUID();
    const title = dto.title.trim(), body = dto.body.trim();
    const existing = await this.prisma.announcement.findUnique({ where: { id }, include: this.announcementInclude });
    const replay = (row: NonNullable<typeof existing>) => {
      if (row.createdByUserId !== userId || row.title !== title || row.body !== body || row.leagueId !== scope.leagueId || row.tournamentId !== scope.tournamentId) {
        throw new ConflictException('This publish request was already used. Refresh announcements before creating a new post.');
      }
      return { success: true, data: { announcement: row, notifiedCount: row.recipientCount, replayed: true }, error: null };
    };
    if (existing) return replay(existing);
    try {
      const announcement = await this.prisma.$transaction(async tx => {
        const created = await tx.announcement.create({ data: {
          id, title, body, status: scope.leagueId ? 'PUBLISHED_SCOPED' : 'PUBLISHED',
          leagueId: scope.leagueId, tournamentId: scope.tournamentId, createdByUserId: userId,
        } });
        const recipients = await tx.user.findMany({ where: this.audience.recipientWhere(scope), select: { id: true, notificationPreferences: true } });
        const enabled = recipients.filter(row => announcementNotificationsEnabled(row.notificationPreferences));
        const excerpt = Array.from(body.replace(/\s+/g, ' ')).slice(0, 220).join('');
        for (let offset = 0; offset < enabled.length; offset += 500) {
          await tx.notification.createMany({ data: enabled.slice(offset, offset + 500).map(row => ({
            userId: row.id, type: 'ANNOUNCEMENT_PUBLISHED' as const,
            title: Array.from(title).slice(0, 160).join(''), message: `${scope.name} · ${excerpt}`,
            href: `/announcements?announcementId=${created.id}`, entityType: 'Announcement', entityId: created.id,
            dedupeKey: `${row.id}:announcement:${created.id}`, eventAt: created.publishedAt,
          })), skipDuplicates: true });
        }
        await tx.auditLog.create({ data: {
          actorUserId: userId, action: 'ANNOUNCEMENT_PUBLISHED', targetType: 'Announcement', targetId: created.id,
          scopeType: scope.tournamentId ? 'TOURNAMENT' : scope.leagueId ? 'LEAGUE' : 'GLOBAL',
          scopeId: scope.tournamentId ?? scope.leagueId,
          metadata: { recipientCount: enabled.length },
        } });
        return tx.announcement.update({ where: { id }, data: { recipientCount: enabled.length }, include: this.announcementInclude });
      }, { timeout: 30_000 });
      return { success: true, data: { announcement, notifiedCount: announcement.recipientCount, replayed: false }, error: null };
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        const completed = await this.prisma.announcement.findUnique({ where: { id }, include: this.announcementInclude });
        if (completed) return replay(completed);
      }
      throw error;
    }
  }

  private readonly announcementInclude = {
    createdBy: { select: userSelect }, league: { select: { id: true, name: true } },
    tournament: { select: { id: true, name: true } },
  } as const;

  async listTickets(userId: string) {
    const manager = await this.isManager(userId);
    const tickets = await this.prisma.supportTicket.findMany({
      where: manager ? undefined : { createdByUserId: userId },
      orderBy: { updatedAt: 'desc' },
      include: this.ticketInclude,
    });
    return { success: true, data: { tickets, isManager: manager }, error: null };
  }

  async createTicket(userId: string, dto: CreateSupportTicketDto) {
    const ticket = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supportTicket.create({
        data: { createdByUserId: userId, subject: dto.subject.trim() },
      });
      await tx.supportTicketMessage.create({
        data: { ticketId: created.id, authorUserId: userId, body: dto.message.trim() },
      });
      return tx.supportTicket.findUniqueOrThrow({ where: { id: created.id }, include: this.ticketInclude });
    });
    return { success: true, data: { ticket }, error: null };
  }

  async getTicket(userId: string, ticketId: string) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId }, include: this.ticketInclude });
    if (!ticket) throw this.notFound();
    await this.assertTicketAccess(userId, ticket.createdByUserId);
    return { success: true, data: { ticket }, error: null };
  }

  async addMessage(userId: string, ticketId: string, dto: CreateTicketMessageDto) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw this.notFound();
    const manager = await this.isManager(userId);
    if (ticket.createdByUserId !== userId && !manager) throw this.forbidden();
    if (ticket.status === 'CLOSED') {
      throw new ForbiddenException({ success: false, data: null, error: { code: 'TICKET_CLOSED', message: 'Closed tickets cannot receive new messages.' } });
    }
    const message = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supportTicketMessage.create({
        data: { ticketId, authorUserId: userId, body: dto.body.trim() },
        include: { author: { select: userSelect } },
      });
      await tx.supportTicket.update({
        where: { id: ticketId },
        data: { updatedAt: new Date() },
      });
      return created;
    });
    return { success: true, data: { message }, error: null };
  }

  async updateTicket(userId: string, ticketId: string, dto: UpdateSupportTicketDto) {
    await this.assertManager(userId);
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId } });
    if (!ticket) throw this.notFound();
    const updated = await this.prisma.supportTicket.update({
      where: { id: ticketId },
      data: { status: dto.status, assignedToUserId: userId },
      include: this.ticketInclude,
    });
    return { success: true, data: { ticket: updated }, error: null };
  }

  private readonly ticketInclude = {
    createdBy: { select: userSelect },
    assignedTo: { select: userSelect },
    messages: { orderBy: { createdAt: 'asc' as const }, include: { author: { select: userSelect } } },
  } as const;

  private async isManager(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    return user?.role === 'SUPER_ADMIN';
  }

  private async assertManager(userId: string) {
    if (!(await this.isManager(userId))) throw this.forbidden('MANAGER_REQUIRED', 'Organizer or administrator access is required.');
  }

  private async assertTicketAccess(userId: string, ownerId: string) {
    if (ownerId !== userId && !(await this.isManager(userId))) throw this.forbidden();
  }

  private forbidden(code = 'SUPPORT_FORBIDDEN', message = 'You do not have access to this support action.') {
    return new ForbiddenException({ success: false, data: null, error: { code, message } });
  }

  private notFound() {
    return new NotFoundException({ success: false, data: null, error: { code: 'SUPPORT_TICKET_NOT_FOUND', message: 'Support ticket could not be found.' } });
  }
}
