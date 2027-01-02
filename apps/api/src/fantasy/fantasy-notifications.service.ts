import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { resolveFantasyRules } from './fantasy.engine.js';
import { computeFantasyTransferWindow } from './fantasy.service.js';

const TICK_INTERVAL_MS = 60_000;
const DEADLINE_WINDOW_MS = 2 * 3_600_000;
const ROUND_OPEN_LOOKBACK_MS = 24 * 3_600_000;
const TRANSFER_UNLOCK_LOOKBACK_MS = 6 * 3_600_000;

function formatIst(date: Date): string {
  return `${date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })} IST`;
}

function prefEnabled(raw: unknown, key: string): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return true;
  return (raw as Record<string, unknown>)[key] !== false;
}

@Injectable()
export class FantasyNotificationsService
  implements OnModuleInit, OnModuleDestroy
{
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private readonly logger = new Logger(FantasyNotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.FANTASY_ENABLED !== 'true' ||
      process.env.FANTASY_NOTIFICATIONS_ENABLED === 'false'
    ) {
      return;
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, TICK_INTERVAL_MS);
    this.timer.unref();
    void this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<{ deadlineAlerts: number; transferAlerts: number }> {
    if (this.running) return { deadlineAlerts: 0, transferAlerts: 0 };
    this.running = true;
    try {
      const deadlineHorizon = new Date(now.getTime() + DEADLINE_WINDOW_MS);
      const contests = await this.prisma.fantasyContest.findMany({
        where: {
          status: 'OPEN',
          rounds: { some: { status: 'OPEN' } },
        },
        select: {
          id: true,
          name: true,
          rules: true,
          rounds: {
            select: {
              id: true,
              number: true,
              name: true,
              status: true,
              openedAt: true,
              deadlineAt: true,
            },
            orderBy: { number: 'asc' },
          },
          entries: {
            where: { manager: { status: 'ACTIVE' } },
            select: {
              id: true,
              managerUserId: true,
              manager: { select: { notificationPreferences: true } },
              squads: {
                select: { roundId: true, lockedAt: true, createdAt: true, transfersUsed: true },
              },
              transfers: {
                select: {
                  roundId: true,
                  outgoingAssetIds: true,
                  incomingAssetIds: true,
                  createdAt: true,
                },
                orderBy: { createdAt: 'desc' },
              },
            },
          },
        },
      });

      const pending: Prisma.NotificationCreateManyInput[] = [];
      let deadlineAlerts = 0;
      let transferAlerts = 0;

      for (const contest of contests) {
        const rules = resolveFantasyRules(contest.rules);
        const openRounds = contest.rounds.filter((r) => r.status === 'OPEN');
        for (const round of openRounds) {
          const notifiedRoundOpenUserIds = new Set<string>();
          const openedAtMs = round.openedAt ? round.openedAt.getTime() : NaN;
          const isRoundRecentlyOpened =
            Number.isFinite(openedAtMs) &&
            openedAtMs <= now.getTime() &&
            openedAtMs > now.getTime() - ROUND_OPEN_LOOKBACK_MS &&
            round.deadlineAt.getTime() > now.getTime();
          if (isRoundRecentlyOpened) {
            const closeLabel = formatIst(round.deadlineAt);
            const windowCopy = rules.weeklyWindowMode === 'FIXED_24H' ? ' (24h window)' : '';
            for (const entry of contest.entries) {
              if (!prefEnabled(entry.manager.notificationPreferences, 'tournamentActivity')) {
                continue;
              }
              pending.push({
                userId: entry.managerUserId,
                type: 'FIXTURE_CHANGED',
                title: `${round.name} is now open`,
                message: `Team selection is open in ${contest.name} until ${closeLabel}${windowCopy}. Save your squad, captain & vice-captain before it auto-closes.`,
                href: `/fantasy/${contest.id}`,
                entityType: 'FantasyRound',
                entityId: round.id,
                dedupeKey: `fantasy:round-open:${entry.id}:${round.id}`,
                eventAt: now,
              });
              notifiedRoundOpenUserIds.add(entry.managerUserId);
              transferAlerts += 1;
            }
          }

          const isDeadlineDue =
            round.deadlineAt.getTime() > now.getTime() &&
            round.deadlineAt.getTime() <= deadlineHorizon.getTime();
          if (isDeadlineDue) {
            const minutesLeft = Math.max(
              1,
              Math.ceil((round.deadlineAt.getTime() - now.getTime()) / 60_000),
            );
            const windowLabel =
              minutesLeft >= 60
                ? `${Math.ceil(minutesLeft / 60)}h`
                : `${minutesLeft}m`;
            for (const entry of contest.entries) {
              if (!prefEnabled(entry.manager.notificationPreferences, 'matchReminders')) {
                continue;
              }
              pending.push({
                userId: entry.managerUserId,
                type: 'MATCH_REMINDER',
                title: `Fantasy deadline in ${windowLabel}`,
                message: `${round.name} locks soon in ${contest.name}. Confirm your squad, captain, and vice-captain.`,
                href: `/fantasy/${contest.id}`,
                entityType: 'FantasyRound',
                entityId: round.id,
                dedupeKey: `fantasy:deadline:${entry.id}:${round.id}:${round.deadlineAt.getTime()}`,
                eventAt: now,
              });
              deadlineAlerts += 1;
            }
          }

          if (rules.transferCadence === 'WEEKLY' && rules.weeklyWindowMode !== 'FIXED_24H') {
            for (const entry of contest.entries) {
              if (notifiedRoundOpenUserIds.has(entry.managerUserId)) continue;
              if (!prefEnabled(entry.manager.notificationPreferences, 'tournamentActivity')) {
                continue;
              }
              const window = computeFantasyTransferWindow(
                contest.rules,
                contest.rounds,
                round,
                entry,
                0,
                now,
              );
              if (!window.nextChangeAt) continue;
              const unlockMs = Date.parse(window.nextChangeAt);
              if (
                !Number.isFinite(unlockMs) ||
                unlockMs > now.getTime() ||
                unlockMs <= now.getTime() - TRANSFER_UNLOCK_LOOKBACK_MS
              ) {
                continue;
              }
              pending.push({
                userId: entry.managerUserId,
                type: 'FIXTURE_CHANGED',
                title: 'Fantasy transfers are now open',
                message: `Your weekly lock has cleared for ${round.name} in ${contest.name}. Review your squad before deadline.`,
                href: `/fantasy/${contest.id}`,
                entityType: 'FantasyRound',
                entityId: round.id,
                dedupeKey: `fantasy:transfers-open:${entry.id}:${round.id}:${unlockMs}`,
                eventAt: now,
              });
              transferAlerts += 1;
            }
          }
        }
      }

      if (pending.length > 0) {
        await this.prisma.notification.createMany({
          data: pending,
          skipDuplicates: true,
        });
      }
      return { deadlineAlerts, transferAlerts };
    } catch (error) {
      this.logger.warn(
        `Fantasy reminder tick skipped: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return { deadlineAlerts: 0, transferAlerts: 0 };
    } finally {
      this.running = false;
    }
  }
}
