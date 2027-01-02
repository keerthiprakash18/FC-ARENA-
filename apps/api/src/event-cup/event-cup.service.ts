import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { ResultsService } from '../results/results.service.js';
import { RedisCacheService } from '../security/redis-cache.service.js';
import type {
  AdminRemoveEventEntryDto,
  BroadcastEventAlertDto,
  CreateEventCampaignDto,
  DecideWalkoverClaimDto,
  PublishEventProofDto,
  RegisterEventCupDto,
  ReviewReferralDto,
  SubmitExtensionRequestDto,
  SubmitWalkoverClaimDto,
  UpdateEventCampaignDto,
} from './event-cup.dto.js';
import {
  DEFAULT_DISCLAIMER,
  DEFAULT_EVENT_TIMELINE,
  DEFAULT_SAFETY_NOTICE,
  buildEventTimeline,
  computeCurrentWindowBoundsIst,
  isSafeHttpsUrl,
  maskGameUid,
  normalizeGameUid,
  resolveCompetitionShape,
  slugifyCampaign,
  validateEventScheduleDates,
} from './event-cup.helpers.js';
import { normalizeWhatsappGroupUrl, safeWhatsappGroupUrl } from '../security/whatsapp-group-url.js';

interface LockedCampaignRow {
  id: string;
  tournamentId: string;
  slug: string;
  status: string;
  slotCap: number;
  registrationDeadlineAt: Date | null;
  whatsappGroupUrl?: string | null;
}

@Injectable()
export class EventCupService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly resultsService?: ResultsService,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  private async invalidatePublicCache() {
    if (!this.cache) return;
    await this.cache.delByPrefix('event-cup:public:v1:').catch(() => {});
  }

  private async assertSuperAdmin(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, status: true },
    });
    if (!user || user.status !== 'ACTIVE' || user.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'SUPER_ADMIN_ONLY',
          message: 'Only FC ARENA owners (Super Admin) can control Event Cup tournaments.',
        },
      });
    }
    return user;
  }

  private async getCampaignBySlug(slug: string, includeDraft = false) {
    const campaign = await this.prisma.eventCampaign.findUnique({
      where: { slug: slug.trim().toLowerCase() },
      include: {
        tournament: {
          include: {
            groups: {
              orderBy: { position: 'asc' },
              include: {
                registrations: {
                  where: { status: 'APPROVED' },
                  include: {
                    standing: true,
                    members: {
                      include: {
                        user: {
                          select: {
                            id: true,
                            fullName: true,
                            player: {
                              select: {
                                playerCode: true,
                                identity: { select: { inGameName: true, isVerified: true } },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!campaign || (!includeDraft && campaign.status === 'DRAFT')) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: {
          code: 'EVENT_CAMPAIGN_NOT_FOUND',
          message: 'Event Cup campaign not found.',
        },
      });
    }
    return campaign;
  }

  private serializeCampaignSummary(
    campaign: {
      id: string;
      slug: string;
      editionLabel: string;
      theme: string;
      status: string;
      slotCap: number;
      registrationDeadlineAt: Date | null;
      windowStartHourIst: number;
      matchWindowHours: number;
      graceMinutes: number;
      walkoverScore: number;
      maxExtensionsPerPlayer: number;
      firstPrize: string;
      secondPrize: string;
      topReferrerPrize: string;
      semiFinalistPerk: string | null;
      safetyNotice: string;
      disclaimerText: string;
      sponsorEnabled: boolean;
      sponsorName: string | null;
      sponsorUrl: string | null;
      timelineJson: unknown;
      popupEnabled: boolean;
      popupVersion: number;
      bannerImageUrl: string | null;
      winnerName: string | null;
      winnerPlayerCode: string | null;
      finalScoreLabel: string | null;
      prizeRefId: string | null;
      prizeDeliveredAt: Date | null;
      proofVerifiedAt: Date | null;
      proofNote: string | null;
      tournament: {
        id: string;
        name: string;
        code: string;
        status: string;
        mode: string;
        competitionFormat: string;
        leagueId?: string;
        league?: { name: string } | null;
        startAt?: Date | null;
        endAt?: Date | null;
      };
    },
    counts: {
      confirmed: number;
      waitlisted: number;
      optedIn?: number;
      ballonSeason?: { id: string; name: string; status: string; minimumMatches: number } | null;
    },
  ) {
    const windowBounds = computeCurrentWindowBoundsIst(
      campaign.windowStartHourIst,
      campaign.matchWindowHours,
    );
    const shape = resolveCompetitionShape(campaign.tournament.competitionFormat);
    return {
      id: campaign.id,
      slug: campaign.slug,
      name: campaign.tournament.name,
      tournamentId: campaign.tournament.id,
      tournamentCode: campaign.tournament.code,
      tournamentStatus: campaign.tournament.status,
      leagueId: campaign.tournament.leagueId ?? null,
      leagueName: campaign.tournament.league?.name ?? null,
      ballonSeason: counts.ballonSeason ?? null,
      competitionFormat: campaign.tournament.competitionFormat,
      formatLabel: shape.formatLabel,
      editionLabel: campaign.editionLabel,
      theme: campaign.theme,
      status: campaign.status,
      slotCap: campaign.slotCap,
      slotsFilled: counts.confirmed,
      slotsLeft: Math.max(0, campaign.slotCap - counts.confirmed),
      waitlistCount: counts.waitlisted,
      isFull: counts.confirmed >= campaign.slotCap,
      registrationDeadlineAt: campaign.registrationDeadlineAt?.toISOString() ?? null,
      startAt: campaign.tournament.startAt?.toISOString() ?? null,
      endAt: campaign.tournament.endAt?.toISOString() ?? null,
      shareUrl: `https://fcarena.in/event-cup?slug=${encodeURIComponent(campaign.slug)}`,
      windowStartHourIst: campaign.windowStartHourIst,
      matchWindowHours: campaign.matchWindowHours,
      graceMinutes: campaign.graceMinutes,
      walkoverScore: campaign.walkoverScore,
      maxExtensionsPerPlayer: campaign.maxExtensionsPerPlayer,
      currentWindow: {
        startsAt: windowBounds.windowStart.toISOString(),
        endsAt: windowBounds.windowEnd.toISOString(),
        msRemaining: windowBounds.msRemaining,
      },
      prizes: {
        first: campaign.firstPrize,
        second: campaign.secondPrize,
        topReferrer: campaign.topReferrerPrize,
        semiFinalistPerk: campaign.semiFinalistPerk,
      },
      safetyNotice: campaign.safetyNotice,
      disclaimerText: campaign.disclaimerText,
      sponsor: campaign.sponsorEnabled && campaign.sponsorName
        ? {
            enabled: true,
            name: campaign.sponsorName,
            url: isSafeHttpsUrl(campaign.sponsorUrl),
          }
        : { enabled: false, name: null, url: null },
      timeline: Array.isArray(campaign.timelineJson)
        ? campaign.timelineJson
        : DEFAULT_EVENT_TIMELINE,
      popup: {
        enabled: campaign.popupEnabled,
        version: campaign.popupVersion,
      },
      bannerImageUrl: isSafeHttpsUrl(campaign.bannerImageUrl),
      watchUrl: `/watch/${encodeURIComponent(campaign.tournament.code)}`,
      proof: campaign.proofVerifiedAt
        ? {
            winnerName: campaign.winnerName,
            winnerPlayerCode: campaign.winnerPlayerCode,
            finalScoreLabel: campaign.finalScoreLabel,
            prizeRefId: campaign.prizeRefId,
            prizeDeliveredAt: campaign.prizeDeliveredAt?.toISOString() ?? null,
            proofVerifiedAt: campaign.proofVerifiedAt.toISOString(),
            proofNote: campaign.proofNote,
          }
        : null,
      ...(counts.optedIn !== undefined ? { alertOptInCount: counts.optedIn } : {}),
    };
  }

  private isMissingTableError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const record = error as { code?: unknown; meta?: { code?: unknown } };
    return record.code === 'P2021' || record.meta?.code === '42P01';
  }

  private async ensureHostLeagueMembership(
    tx: Pick<Prisma.TransactionClient, 'leagueMember' | 'league'>,
    leagueId: string | null | undefined,
    userId: string,
  ) {
    if (
      !leagueId ||
      typeof tx.leagueMember?.findUnique !== 'function' ||
      typeof tx.league?.findUnique !== 'function'
    ) {
      return;
    }
    const existingMember = await tx.leagueMember.findUnique({
      where: { leagueId_userId: { leagueId, userId } },
      select: { id: true },
    });
    if (existingMember) return;
    const [userLeagueCount, hostLeague] = await Promise.all([
      tx.leagueMember.count({ where: { userId } }),
      tx.league.findUnique({
        where: { id: leagueId },
        select: { maxMembers: true, _count: { select: { members: true } } },
      }),
    ]);
    if (
      hostLeague &&
      userLeagueCount < 4 &&
      hostLeague._count.members < hostLeague.maxMembers
    ) {
      await tx.leagueMember.create({
        data: {
          leagueId,
          userId,
          type: userLeagueCount === 0 ? 'PRIMARY' : 'SECONDARY',
        },
      });
      if (typeof (tx as Prisma.TransactionClient).leagueApplication?.updateMany === 'function') {
        await (tx as Prisma.TransactionClient).leagueApplication.updateMany({
          where: { leagueId, userId, status: 'PENDING' },
          data: { status: 'APPROVED', reviewedAt: new Date() },
        });
      }
    }
  }

  private async findLinkedBallonSeason(leagueId: string | undefined, tournamentId: string) {
    if (typeof this.prisma.ballonSeason?.findMany !== 'function') return null;
    try {
      const seasons = await this.prisma.ballonSeason.findMany({
        where: { status: { in: ['LIVE', 'LOCKED'] } },
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
        take: 15,
        select: {
          id: true,
          name: true,
          status: true,
          minimumMatches: true,
          eligibleLeagueIds: true,
          eligibleTournamentIds: true,
        },
      });
      const match = seasons.find((s) => {
        const tIds = Array.isArray(s.eligibleTournamentIds) ? (s.eligibleTournamentIds as unknown[]).map(String) : [];
        const lIds = Array.isArray(s.eligibleLeagueIds) ? (s.eligibleLeagueIds as unknown[]).map(String) : [];
        if (tIds.includes(tournamentId)) return true;
        return tIds.length === 0 && Boolean(leagueId && lIds.includes(leagueId));
      });
      return match
        ? { id: match.id, name: match.name, status: match.status, minimumMatches: match.minimumMatches }
        : null;
    } catch (error) {
      if (this.isMissingTableError(error)) return null;
      throw error;
    }
  }

  private async resolveHostLeague(explicitLeagueId?: string) {
    if (explicitLeagueId) {
      return this.prisma.league.findUnique({
        where: { id: explicitLeagueId },
        select: { id: true, name: true },
      });
    }
    const exactGlobal = await this.prisma.league.findFirst({
      where: { name: { equals: 'FC ARENA GLOBAL', mode: 'insensitive' } },
      select: { id: true, name: true },
    });
    if (exactGlobal) return exactGlobal;
    const anyGlobal = await this.prisma.league.findFirst({
      where: { name: { contains: 'GLOBAL', mode: 'insensitive' } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true },
    });
    if (anyGlobal) return anyGlobal;
    return this.prisma.league.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true },
    });
  }

  private async entryCounts(campaignId: string) {
    const grouped = await this.prisma.eventCampaignEntry.groupBy({
      by: ['status'],
      where: { campaignId },
      _count: { _all: true },
    });
    let confirmed = 0;
    let waitlisted = 0;
    for (const row of grouped) {
      if (row.status === 'CONFIRMED') confirmed = row._count._all;
      if (row.status === 'WAITLISTED') waitlisted = row._count._all;
    }
    return { confirmed, waitlisted };
  }

  async getActiveCampaign(viewerUserId?: string) {
    const loadActivePublic = async () => {
      const campaign = await this.prisma.eventCampaign.findFirst({
        where: {
          status: { in: ['OPEN', 'LIVE', 'COMPLETED'] },
        },
        orderBy: [{ popupEnabled: 'desc' }, { updatedAt: 'desc' }],
        include: {
          tournament: {
            select: {
              id: true,
              name: true,
              code: true,
              status: true,
              mode: true,
              competitionFormat: true,
              leagueId: true,
              league: { select: { name: true } },
              startAt: true,
              endAt: true,
            },
          },
        },
      });
      if (!campaign) return null;
      const [counts, ballonSeason] = await Promise.all([
        this.entryCounts(campaign.id),
        this.findLinkedBallonSeason(campaign.tournament.leagueId, campaign.tournament.id),
      ]);
      return {
        campaignId: campaign.id,
        whatsappGroupUrl: safeWhatsappGroupUrl(campaign.whatsappGroupUrl),
        summary: this.serializeCampaignSummary(campaign, { ...counts, ballonSeason }),
      };
    };
    const active = this.cache
      ? await this.cache.getOrSetJson('event-cup:public:v1:active', 20, loadActivePublic)
      : await loadActivePublic();
    if (!active) {
      return { success: true, data: { campaign: null, myEntry: null }, error: null };
    }
    const myEntry = viewerUserId
      ? await this.prisma.eventCampaignEntry.findUnique({
          where: { campaignId_userId: { campaignId: active.campaignId, userId: viewerUserId } },
          select: {
            status: true,
            slotNumber: true,
            waitlistOrder: true,
            maskedGameUid: true,
            noShowCount: true,
            extensionsUsed: true,
          },
        })
      : null;
    return {
      success: true,
      data: {
        campaign: active.summary,
        myEntry,
        myWhatsappGroupUrl: myEntry?.status === 'CONFIRMED' ? active.whatsappGroupUrl : null,
      },
      error: null,
    };
  }

  async listPublicCampaigns() {
    const loadList = async () => {
      const rows = await this.prisma.eventCampaign.findMany({
        where: { status: { in: ['OPEN', 'LIVE', 'COMPLETED'] } },
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
        take: 20,
        include: {
          tournament: {
            select: {
              id: true,
              name: true,
              code: true,
              status: true,
              mode: true,
              competitionFormat: true,
              startAt: true,
              endAt: true,
            },
          },
        },
      });
      const grouped = rows.length
        ? await this.prisma.eventCampaignEntry.groupBy({
            by: ['campaignId', 'status'],
            where: { campaignId: { in: rows.map((r) => r.id) } },
            _count: { _all: true },
          })
        : [];
      const countsByCampaign = new Map<string, { confirmed: number; waitlisted: number }>();
      for (const item of grouped) {
        const bucket = countsByCampaign.get(item.campaignId) ?? { confirmed: 0, waitlisted: 0 };
        if (item.status === 'CONFIRMED') bucket.confirmed += item._count._all;
        else if (item.status === 'WAITLISTED') bucket.waitlisted += item._count._all;
        countsByCampaign.set(item.campaignId, bucket);
      }
      return rows.map((row) =>
        this.serializeCampaignSummary(
          row,
          countsByCampaign.get(row.id) ?? { confirmed: 0, waitlisted: 0 },
        ),
      );
    };
    const campaigns = this.cache
      ? await this.cache.getOrSetJson('event-cup:public:v1:list', 20, loadList)
      : await loadList();
    return { success: true, data: { campaigns }, error: null };
  }

  async getCampaignHub(slug: string, viewerUserId?: string) {
    const campaign = await this.getCampaignBySlug(slug, false);
    const [counts, ballonSeason, myEntry, viewerAccount, optIn, myMatches, pendingMatchesCount, verifiedMatchesCount, confirmedEntries, standingAdjustments] =
      await Promise.all([
        this.entryCounts(campaign.id),
        this.findLinkedBallonSeason(campaign.tournament.leagueId, campaign.tournament.id),
        viewerUserId
          ? this.prisma.eventCampaignEntry.findUnique({
              where: { campaignId_userId: { campaignId: campaign.id, userId: viewerUserId } },
              include: {
                registration: {
                  select: {
                    id: true,
                    status: true,
                    group: { select: { id: true, name: true } },
                  },
                },
              },
            })
          : null,
        viewerUserId
          ? this.prisma.user.findUnique({
              where: { id: viewerUserId },
              select: { role: true, status: true },
            })
          : null,
        viewerUserId
          ? this.prisma.eventCampaignAlertOptIn.findUnique({
              where: { topic_userId: { topic: 'NEXT_EVENT_CUP', userId: viewerUserId } },
              select: { id: true },
            })
          : null,
        viewerUserId
          ? this.prisma.match.findMany({
              where: {
                tournamentId: campaign.tournamentId,
                fixture: {
                  OR: [
                    { homeRegistration: { members: { some: { userId: viewerUserId } } } },
                    { awayRegistration: { members: { some: { userId: viewerUserId } } } },
                  ],
                },
              },
              orderBy: { fixture: { sequence: 'asc' } },
              take: 12,
              include: {
                fixture: {
                  include: {
                    homeRegistration: {
                      include: {
                        members: {
                          include: {
                            user: {
                              select: {
                                id: true,
                                fullName: true,
                                player: { select: { playerCode: true, identity: { select: { inGameName: true } } } },
                              },
                            },
                          },
                        },
                      },
                    },
                    awayRegistration: {
                      include: {
                        members: {
                          include: {
                            user: {
                              select: {
                                id: true,
                                fullName: true,
                                player: { select: { playerCode: true, identity: { select: { inGameName: true } } } },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
                confirmedResult: { select: { homeScore: true, awayScore: true } },
              },
            })
          : [],
        this.prisma.match.count({
          where: { tournamentId: campaign.tournamentId, status: { in: ['UNSCHEDULED', 'SCHEDULED', 'LIVE'] } },
        }),
        this.prisma.match.count({
          where: { tournamentId: campaign.tournamentId, status: 'COMPLETED' },
        }),
        // Strictly privacy-safe public roster: slot #, display name, playerCode, group, verified flag (NO PII / NO UID).
        this.prisma.eventCampaignEntry.findMany({
          where: { campaignId: campaign.id, status: 'CONFIRMED' },
          orderBy: [{ slotNumber: 'asc' }, { joinedAt: 'asc' }],
          take: 1024,
          select: {
            slotNumber: true,
            registration: {
              select: {
                entryName: true,
                group: { select: { name: true } },
              },
            },
            user: {
              select: {
                fullName: true,
                player: {
                  select: {
                    playerCode: true,
                    identity: { select: { inGameName: true, isVerified: true } },
                  },
                },
              },
            },
          },
        }),
        typeof this.prisma.tournamentStandingAdjustment?.findMany === 'function'
          ? this.prisma.tournamentStandingAdjustment.findMany({
              where: { tournamentId: campaign.tournamentId, revokedAt: null },
              select: { registrationId: true, pointsDelta: true, goalsForDelta: true, goalsAgainstDelta: true },
            })
          : Promise.resolve([]),
      ]);

    const adjByReg = new Map<string, { pointsDelta: number; gdDelta: number }>();
    for (const adj of standingAdjustments) {
      const bucket = adjByReg.get(adj.registrationId) ?? { pointsDelta: 0, gdDelta: 0 };
      bucket.pointsDelta += adj.pointsDelta;
      bucket.gdDelta += adj.goalsForDelta - adj.goalsAgainstDelta;
      adjByReg.set(adj.registrationId, bucket);
    }

    const viewerProfile = viewerUserId
      ? await this.prisma.player.findUnique({
          where: { userId: viewerUserId },
          select: {
            playerCode: true,
            identity: { select: { inGameName: true, gameUid: true, isVerified: true } },
          },
        })
      : null;

    const groups = campaign.tournament.groups.map((group) => ({
      id: group.id,
      name: group.name,
      rows: group.registrations
        .map((reg) => {
          const member = reg.members[0]?.user;
          const adj = adjByReg.get(reg.id);
          return {
            registrationId: reg.id,
            playerName:
              reg.entryName ||
              member?.player?.identity?.inGameName ||
              member?.fullName ||
              'Player',
            playerCode: member?.player?.playerCode ?? null,
            played: reg.standing?.played ?? 0,
            wins: reg.standing?.wins ?? 0,
            draws: reg.standing?.draws ?? 0,
            losses: reg.standing?.losses ?? 0,
            goalDifference: (reg.standing?.goalDifference ?? 0) + (adj?.gdDelta ?? 0),
            points: (reg.standing?.points ?? 0) + (adj?.pointsDelta ?? 0),
          };
        })
        .sort((a, b) => b.points - a.points || b.goalDifference - a.goalDifference),
    }));

    const mappedMyMatches = myMatches.map((m) => {
      const homeUser = m.fixture.homeRegistration?.members[0]?.user;
      const awayUser = m.fixture.awayRegistration?.members[0]?.user;
      const isHome = homeUser?.id === viewerUserId;
      const opponent = isHome ? awayUser : homeUser;
      return {
        matchId: m.id,
        roundName: m.fixture.roundName,
        status: m.status,
        scheduledAt: m.fixture.scheduledAt?.toISOString() ?? null,
        opponentName: opponent?.player?.identity?.inGameName || opponent?.fullName || 'TBD',
        opponentPlayerCode: opponent?.player?.playerCode ?? null,
        homeName: homeUser?.player?.identity?.inGameName || homeUser?.fullName || 'TBD',
        awayName: awayUser?.player?.identity?.inGameName || awayUser?.fullName || 'TBD',
        myReady: isHome ? Boolean(m.homeReadyAt) : Boolean(m.awayReadyAt),
        opponentReady: isHome ? Boolean(m.awayReadyAt) : Boolean(m.homeReadyAt),
        score: m.confirmedResult
          ? { home: m.confirmedResult.homeScore, away: m.confirmedResult.awayScore }
          : null,
      };
    });

    const participants = confirmedEntries.map((entry, idx) => {
      const slotNumber = entry.slotNumber ?? idx + 1;
      const inGameName = entry.user.player?.identity?.inGameName?.trim() || null;
      return {
        slotNumber,
        displayName: viewerUserId
          ? entry.registration.entryName || inGameName || entry.user.fullName
          : inGameName || `Player #${slotNumber}`,
        playerCode: entry.user.player?.playerCode ?? null,
        groupName: entry.registration.group?.name ?? null,
        isVerified: entry.user.player?.identity?.isVerified ?? false,
      };
    });

    const isSuperAdmin =
      viewerAccount?.status === 'ACTIVE' && viewerAccount.role === 'SUPER_ADMIN';
    const isConfirmed = myEntry?.status === 'CONFIRMED';
    const whatsappGroupUrl =
      isSuperAdmin || isConfirmed
        ? safeWhatsappGroupUrl(campaign.whatsappGroupUrl)
        : null;

    return {
      success: true,
      data: {
        campaign: this.serializeCampaignSummary(campaign, { ...counts, ballonSeason }),
        registrationClosed: campaign.status === 'OPEN' && campaign.tournament.status !== 'REGISTRATION_OPEN',
        whatsappGroupUrl,
        whatsappGroupAdminPreview: Boolean(whatsappGroupUrl && isSuperAdmin && !isConfirmed),
        progress: {
          matchesVerified: verifiedMatchesCount,
          matchesPending: pendingMatchesCount,
          totalGroups: campaign.tournament.groups.length,
        },
        myEntry: myEntry
          ? {
              status: myEntry.status,
              slotNumber: myEntry.slotNumber,
              waitlistOrder: myEntry.waitlistOrder,
              groupName: myEntry.registration.group?.name ?? null,
              maskedGameUid: myEntry.maskedGameUid,
              noShowCount: myEntry.noShowCount,
              extensionsUsed: myEntry.extensionsUsed,
              joinedAt: myEntry.joinedAt.toISOString(),
            }
          : null,
        myProfile: viewerProfile
          ? {
              playerCode: viewerProfile.playerCode,
              inGameName: viewerProfile.identity?.inGameName ?? null,
              maskedGameUid: maskGameUid(viewerProfile.identity?.gameUid),
              hasGameUid: Boolean(normalizeGameUid(viewerProfile.identity?.gameUid)),
              isVerified: viewerProfile.identity?.isVerified ?? false,
            }
          : null,
        alertOptedIn: Boolean(optIn),
        myMatches: mappedMyMatches,
        participants,
        groups,
      },
      error: null,
    };
  }

  async register(slug: string, userId: string, dto: RegisterEventCupDto) {
    const cleanedSlug = slug.trim().toLowerCase();
    const idempotencyKey = dto.idempotencyKey?.trim().slice(0, 100) || null;

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        status: true,
        player: {
          select: {
            id: true,
            playerCode: true,
            identity: { select: { inGameName: true, gameUid: true } },
          },
        },
      },
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: { code: 'ACCOUNT_INACTIVE', message: 'An active player account is required to join.' },
      });
    }

    const suppliedUid = normalizeGameUid(dto.gameUid);
    const savedUid = normalizeGameUid(user.player?.identity?.gameUid);
    const normalizedGameUid = suppliedUid ?? savedUid;
    if (!normalizedGameUid) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'GAME_UID_REQUIRED',
          message: 'Enter your FC Mobile Game UID (4+ characters) to register and prevent duplicate accounts.',
        },
      });
    }
    const maskedGameUid = maskGameUid(normalizedGameUid);
    const entryDisplayName = user.player?.identity?.inGameName || user.fullName;

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const lockedRows = await tx.$queryRaw<LockedCampaignRow[]>(Prisma.sql`
          SELECT id, "tournamentId", slug, status, "slotCap", "registrationDeadlineAt", "whatsappGroupUrl"
          FROM "event_campaigns"
          WHERE slug = ${cleanedSlug}
          FOR UPDATE
        `);
        const campaign = lockedRows[0];
        if (!campaign || campaign.status === 'DRAFT' || campaign.status === 'ARCHIVED') {
          throw new NotFoundException({
            success: false,
            data: null,
            error: { code: 'EVENT_CAMPAIGN_NOT_FOUND', message: 'Event Cup campaign not found.' },
          });
        }
        if (campaign.status !== 'OPEN') {
          throw new BadRequestException({
            success: false,
            data: null,
            error: { code: 'EVENT_REG_CLOSED', message: 'Registrations are closed for this Event Cup.' },
          });
        }
        const linkedTournament = await tx.tournament.findUnique({
          where: { id: campaign.tournamentId },
          select: { status: true, leagueId: true },
        });
        if (!linkedTournament || linkedTournament.status !== 'REGISTRATION_OPEN') {
          throw new BadRequestException({
            success: false,
            data: null,
            error: {
              code: 'EVENT_REG_CLOSED',
              message: 'Registrations are closed while groups and fixtures are being prepared.',
            },
          });
        }
        if (campaign.registrationDeadlineAt && campaign.registrationDeadlineAt.getTime() < Date.now()) {
          throw new BadRequestException({
            success: false,
            data: null,
            error: { code: 'EVENT_DEADLINE_PASSED', message: 'The registration deadline has passed.' },
          });
        }

        // Idempotent submit key check
        if (idempotencyKey) {
          const sameKey = await tx.eventCampaignEntry.findUnique({
            where: { campaignId_idempotencyKey: { campaignId: campaign.id, idempotencyKey } },
          });
          if (sameKey) {
            if (sameKey.userId !== userId) {
              throw new ConflictException({
                success: false,
                data: null,
                error: {
                  code: 'IDEMPOTENCY_KEY_CONFLICT',
                  message: 'This idempotency key is already associated with another registration.',
                },
              });
            }
            return {
              entry: sameKey,
              idempotent: true,
              tournamentId: campaign.tournamentId,
              whatsappGroupUrl: campaign.whatsappGroupUrl ?? null,
            };
          }
        }

        // Existing user entry check
        const existingEntry = await tx.eventCampaignEntry.findUnique({
          where: { campaignId_userId: { campaignId: campaign.id, userId } },
        });
        if (existingEntry) {
          if (existingEntry.status === 'DISQUALIFIED') {
            throw new ForbiddenException({
              success: false,
              data: null,
              error: { code: 'EVENT_DISQUALIFIED', message: 'This account is ineligible for this Event Cup due to prior no-shows.' },
            });
          }
          if (existingEntry.status === 'CONFIRMED' || existingEntry.status === 'WAITLISTED') {
            return {
              entry: existingEntry,
              idempotent: true,
              tournamentId: campaign.tournamentId,
              whatsappGroupUrl: campaign.whatsappGroupUrl ?? null,
            };
          }
        }

        // Normalized Game UID duplicate prevention across accounts in this campaign
        const duplicateUid = await tx.eventCampaignEntry.findFirst({
          where: {
            campaignId: campaign.id,
            normalizedGameUid,
            status: { in: ['CONFIRMED', 'WAITLISTED'] },
            userId: { not: userId },
          },
          select: { id: true },
        });
        if (duplicateUid) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'DUPLICATE_GAME_UID',
              message: 'This FC Mobile Game UID is already registered in this Event Cup.',
            },
          });
        }

        // Save Game UID on player identity if missing (without overwriting a locked/verified UID)
        if (user.player?.identity && !user.player.identity.gameUid && suppliedUid) {
          const uidTaken = await tx.playerIdentity.findFirst({
            where: { gameUid: suppliedUid, playerId: { not: user.player.id } },
            select: { id: true },
          });
          if (!uidTaken) {
            await tx.playerIdentity.updateMany({
              where: { playerId: user.player.id, gameUid: null },
              data: { gameUid: suppliedUid },
            });
          }
        }

        const confirmedCount = await tx.eventCampaignEntry.count({
          where: { campaignId: campaign.id, status: 'CONFIRMED' },
        });

        let assignedStatus: 'CONFIRMED' | 'WAITLISTED' = 'CONFIRMED';
        let slotNumber: number | null = null;
        let waitlistOrder: number | null = null;
        if (confirmedCount < campaign.slotCap) {
          assignedStatus = 'CONFIRMED';
          const usedSlots = await tx.eventCampaignEntry.findMany({
            where: { campaignId: campaign.id, status: 'CONFIRMED', slotNumber: { not: null } },
            select: { slotNumber: true },
          });
          const taken = new Set(usedSlots.map((r) => r.slotNumber!));
          slotNumber = 1;
          while (taken.has(slotNumber)) slotNumber += 1;
        } else {
          assignedStatus = 'WAITLISTED';
          const maxWait = await tx.eventCampaignEntry.aggregate({
            where: { campaignId: campaign.id, status: 'WAITLISTED' },
            _max: { waitlistOrder: true },
          });
          waitlistOrder = (maxWait._max.waitlistOrder ?? 0) + 1;
        }

        const regStatus = assignedStatus === 'CONFIRMED' ? 'APPROVED' : 'PENDING';
        let registrationId: string;

        if (existingEntry) {
          await tx.tournamentRegistration.update({
            where: { id: existingEntry.registrationId },
            data: { status: regStatus, entryName: entryDisplayName },
          });
          registrationId = existingEntry.registrationId;
        } else {
          const existingReg = await tx.tournamentRegistration.findFirst({
            where: { tournamentId: campaign.tournamentId, registeredByUserId: userId },
            select: { id: true },
          });
          if (existingReg) {
            await tx.tournamentRegistration.update({
              where: { id: existingReg.id },
              data: { status: regStatus, entryName: entryDisplayName },
            });
            registrationId = existingReg.id;
          } else {
            const reg = await tx.tournamentRegistration.create({
              data: {
                id: randomUUID(),
                tournamentId: campaign.tournamentId,
                registeredByUserId: userId,
                entryName: entryDisplayName,
                sortOrder: slotNumber ?? 9999,
                status: regStatus,
              },
            });
            registrationId = reg.id;
            await tx.tournamentRegistrationMember.create({
              data: {
                id: randomUUID(),
                tournamentId: campaign.tournamentId,
                registrationId: reg.id,
                userId,
              },
            });
          }
        }

        const entry = existingEntry
          ? await tx.eventCampaignEntry.update({
              where: { id: existingEntry.id },
              data: {
                status: assignedStatus,
                slotNumber,
                waitlistOrder,
                normalizedGameUid,
                maskedGameUid,
                idempotencyKey,
                withdrawnAt: null,
                joinedAt: new Date(),
              },
            })
          : await tx.eventCampaignEntry.create({
              data: {
                id: randomUUID(),
                campaignId: campaign.id,
                registrationId,
                userId,
                status: assignedStatus,
                slotNumber,
                waitlistOrder,
                normalizedGameUid,
                maskedGameUid,
                idempotencyKey,
              },
            });

        // Auto-enroll player into the Event Cup host league (e.g. FC ARENA GLOBAL, cap 1000)
        // immediately on registration (both CONFIRMED and WAITLISTED) when they have a free
        // league slot (< 4). Never block Event Cup registration if already in 4 leagues.
        if (assignedStatus === 'CONFIRMED' || assignedStatus === 'WAITLISTED') {
          await this.ensureHostLeagueMembership(tx, linkedTournament.leagueId, userId);
        }

        const regDedupeKey = `event-cup:reg:${campaign.id}:${userId}:${entry.status}:${entry.slotNumber ?? entry.waitlistOrder}`;
        await tx.notification.upsert({
          where: { dedupeKey: regDedupeKey },
          create: {
            id: randomUUID(),
            userId,
            type: assignedStatus === 'CONFIRMED' ? 'TOURNAMENT_APPLICATION_APPROVED' : 'TOURNAMENT_APPLICATION_SUBMITTED',
            title: assignedStatus === 'CONFIRMED' ? `Slot #${slotNumber} Confirmed` : `Waitlist #${waitlistOrder}`,
            message:
              assignedStatus === 'CONFIRMED'
                ? 'Your free Event Cup slot is confirmed. Save your Entry Pass PNG!'
                : 'Event Cup is full right now. You are in the FIFO waitlist and will auto-promote if a slot opens.',
            href: '/event-cup',
            entityType: 'EventCampaign',
            entityId: campaign.id,
            dedupeKey: regDedupeKey,
            eventAt: new Date(),
          },
          update: {},
        });

        return {
          entry,
          idempotent: false,
          tournamentId: campaign.tournamentId,
          whatsappGroupUrl: campaign.whatsappGroupUrl ?? null,
        };
      });

      await this.invalidatePublicCache();
      const counts = await this.entryCounts(result.entry.campaignId);
      return {
        success: true,
        data: {
          idempotent: result.idempotent,
          whatsappGroupUrl:
            result.entry.status === 'CONFIRMED'
              ? safeWhatsappGroupUrl(result.whatsappGroupUrl)
              : null,
          entry: {
            status: result.entry.status,
            slotNumber: result.entry.slotNumber,
            waitlistOrder: result.entry.waitlistOrder,
            maskedGameUid: result.entry.maskedGameUid,
          },
          counts,
        },
        error: null,
      };
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'DUPLICATE_REGISTRATION',
            message: 'Duplicate registration or FC Mobile Game UID detected for this Event Cup.',
          },
        });
      }
      throw error;
    }
  }

  async withdraw(slug: string, userId: string) {
    const cleanedSlug = slug.trim().toLowerCase();
    const outcome = await this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<LockedCampaignRow[]>(Prisma.sql`
        SELECT id, "tournamentId", slug, status, "slotCap", "registrationDeadlineAt"
        FROM "event_campaigns"
        WHERE slug = ${cleanedSlug}
        FOR UPDATE
      `);
      const campaign = lockedRows[0];
      if (!campaign) {
        throw new NotFoundException('Event Cup campaign not found.');
      }
      if (campaign.status !== 'OPEN') {
        throw new BadRequestException('Cannot withdraw after registration closes or matches start.');
      }
      const linkedTournament = await tx.tournament.findUnique({
        where: { id: campaign.tournamentId },
        select: { status: true, leagueId: true },
      });
      if (!linkedTournament || linkedTournament.status !== 'REGISTRATION_OPEN') {
        throw new BadRequestException('Cannot withdraw after registration closes for the draw.');
      }

      const entry = await tx.eventCampaignEntry.findUnique({
        where: { campaignId_userId: { campaignId: campaign.id, userId } },
      });
      if (!entry || !['CONFIRMED', 'WAITLISTED'].includes(entry.status)) {
        throw new NotFoundException('No active registration found to withdraw.');
      }

      const freedSlot = entry.status === 'CONFIRMED' ? entry.slotNumber : null;
      await tx.eventCampaignEntry.update({
        where: { id: entry.id },
        data: {
          status: 'WITHDRAWN',
          slotNumber: null,
          waitlistOrder: null,
          withdrawnAt: new Date(),
        },
      });
      await tx.tournamentRegistration.update({
        where: { id: entry.registrationId },
        data: { status: 'WITHDRAWN' },
      });

      let promotedUserId: string | null = null;
      if (freedSlot !== null) {
        const nextWaitlisted = await tx.eventCampaignEntry.findFirst({
          where: { campaignId: campaign.id, status: 'WAITLISTED' },
          orderBy: [{ waitlistOrder: 'asc' }, { joinedAt: 'asc' }],
        });
        if (nextWaitlisted) {
          await tx.eventCampaignEntry.update({
            where: { id: nextWaitlisted.id },
            data: {
              status: 'CONFIRMED',
              slotNumber: freedSlot,
              waitlistOrder: null,
              promotedAt: new Date(),
            },
          });
          await tx.tournamentRegistration.update({
            where: { id: nextWaitlisted.registrationId },
            data: { status: 'APPROVED', sortOrder: freedSlot },
          });
          await this.ensureHostLeagueMembership(tx, linkedTournament.leagueId, nextWaitlisted.userId);
          promotedUserId = nextWaitlisted.userId;

          const promotedDedupeKey = `event-cup:promoted:${campaign.id}:${nextWaitlisted.userId}:${nextWaitlisted.id}`;
          await tx.notification.upsert({
            where: { dedupeKey: promotedDedupeKey },
            create: {
              id: randomUUID(),
              userId: nextWaitlisted.userId,
              type: 'TOURNAMENT_APPLICATION_APPROVED',
              title: `You got Slot #${freedSlot}!`,
              message: 'A slot opened up and you were auto-promoted from the waitlist.',
              href: '/event-cup',
              entityType: 'EventCampaign',
              entityId: campaign.id,
              dedupeKey: promotedDedupeKey,
              eventAt: new Date(),
            },
            update: {},
          });
        }
      }

      // Compact remaining waitlist order cleanly (1, 2, 3...)
      const remaining = await tx.eventCampaignEntry.findMany({
        where: { campaignId: campaign.id, status: 'WAITLISTED' },
        orderBy: [{ waitlistOrder: 'asc' }, { joinedAt: 'asc' }],
        select: { id: true },
      });
      for (let i = 0; i < remaining.length; i += 1) {
        await tx.eventCampaignEntry.update({
          where: { id: remaining[i].id },
          data: { waitlistOrder: i + 1 },
        });
      }

      return { withdrawn: true, promotedUserId, freedSlot, campaignId: campaign.id };
    });

    await this.invalidatePublicCache();
    const counts = await this.entryCounts(outcome.campaignId);
    return { success: true, data: { ...outcome, counts }, error: null };
  }

  async optInNextEventAlert(slug: string, userId: string) {
    const campaign = await this.getCampaignBySlug(slug, false);
    await this.prisma.eventCampaignAlertOptIn.upsert({
      where: { topic_userId: { topic: 'NEXT_EVENT_CUP', userId } },
      create: {
        id: randomUUID(),
        campaignId: campaign.id,
        userId,
        topic: 'NEXT_EVENT_CUP',
      },
      update: { campaignId: campaign.id },
    });
    return { success: true, data: { optedIn: true }, error: null };
  }

  async getShareCardData(slug: string, kindRaw: string | undefined, userId?: string) {
    const campaign = await this.getCampaignBySlug(slug, false);
    const kind = (kindRaw ?? 'ENTRY_PASS').toUpperCase();
    const counts = await this.entryCounts(campaign.id);

    if (kind === 'CHAMPION') {
      return {
        success: true,
        data: {
          kind: 'CHAMPION',
          theme: campaign.theme,
          editionLabel: campaign.editionLabel,
          tournamentName: campaign.tournament.name,
          displayName: campaign.winnerName || 'Champion TBD',
          playerCode: campaign.winnerPlayerCode || campaign.tournament.code,
          finalScoreLabel: campaign.finalScoreLabel || null,
          prizeLabel: campaign.firstPrize,
          prizeRefId: campaign.prizeRefId || null,
          prizeDeliveredAt: campaign.prizeDeliveredAt?.toISOString() ?? null,
          proofVerified: Boolean(campaign.proofVerifiedAt),
          startAt: campaign.tournament.startAt?.toISOString() ?? null,
          disclaimerText: campaign.disclaimerText,
          shareUrl: `https://fcarena.in/event-cup?slug=${encodeURIComponent(campaign.slug)}`,
        },
        error: null,
      };
    }

    if (!userId) {
      throw new ForbiddenException('Sign in to generate your personal Event Cup card.');
    }

    const [entry, player] = await Promise.all([
      this.prisma.eventCampaignEntry.findUnique({
        where: { campaignId_userId: { campaignId: campaign.id, userId } },
        include: {
          registration: {
            select: {
              entryName: true,
              group: { select: { name: true } },
              standing: { select: { wins: true, draws: true, losses: true, played: true } },
            },
          },
        },
      }),
      this.prisma.player.findUnique({
        where: { userId },
        select: {
          playerCode: true,
          user: { select: { fullName: true } },
          identity: { select: { inGameName: true, gameUid: true, isVerified: true } },
        },
      }),
    ]);

    if (!player) {
      throw new NotFoundException('Player profile not found.');
    }

    // Strictly ZERO PII: never include email, phone, DOB, or full gameUid!
    const displayName =
      entry?.registration.entryName || player.identity?.inGameName || player.user.fullName;
    const maskedUid = entry?.maskedGameUid || maskGameUid(player.identity?.gameUid) || '••••';

    return {
      success: true,
      data: {
        kind: kind === 'SEMI_FINAL' ? 'SEMI_FINAL' : 'ENTRY_PASS',
        theme: campaign.theme,
        editionLabel: campaign.editionLabel,
        tournamentName: campaign.tournament.name,
        displayName,
        playerCode: player.playerCode,
        isVerified: player.identity?.isVerified ?? false,
        slotNumber: entry?.slotNumber ?? null,
        waitlistOrder: entry?.waitlistOrder ?? null,
        slotCap: campaign.slotCap,
        slotsFilled: counts.confirmed,
        groupName: entry?.registration.group?.name ?? null,
        maskedGameUid: maskedUid,
        record: {
          played: entry?.registration.standing?.played ?? 0,
          wins: entry?.registration.standing?.wins ?? 0,
          draws: entry?.registration.standing?.draws ?? 0,
          losses: entry?.registration.standing?.losses ?? 0,
        },
        watchUrl: `https://fcarena.in/watch/${encodeURIComponent(campaign.tournament.code)}`,
        startAt: campaign.tournament.startAt?.toISOString() ?? null,
        disclaimerText: campaign.disclaimerText,
        shareUrl: `https://fcarena.in/register?ref=${encodeURIComponent(player.playerCode)}&utm_source=event_card&utm_campaign=${encodeURIComponent(campaign.slug)}`,
      },
      error: null,
    };
  }

  async getReferralLeaderboard(slug: string, viewerUserId?: string) {
    const campaign = await this.getCampaignBySlug(slug, false);
    const createdAtFilter = campaign.createdAt ? { createdAt: { gte: campaign.createdAt } } : {};
    const campaignSlugLower = campaign.slug.toLowerCase();
    const campaignJsonFilter = {
      OR: [
        { metadata: { path: ['campaign'], equals: campaignSlugLower } },
        { metadata: { path: ['utm_campaign'], equals: campaignSlugLower } },
      ],
    };
    const [rawReferralLogs, rawSignupLogs, manualFlags, walkoverMatches, entries] = await Promise.all([
      this.prisma.auditLog.findMany({
        where: {
          action: 'GROWTH_REFERRAL_LINKED',
          targetType: 'PLAYER_REFERRAL',
          ...createdAtFilter,
          ...campaignJsonFilter,
        },
        select: { actorUserId: true, targetId: true, metadata: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      }),
      this.prisma.auditLog.findMany({
        where: {
          action: 'GROWTH_SIGNUP_ATTRIBUTION',
          targetType: 'USER',
          ...createdAtFilter,
          ...campaignJsonFilter,
        },
        select: { actorUserId: true, metadata: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      }),
      this.prisma.eventCampaignReferralFlag.findMany({
        where: { campaignId: campaign.id },
      }),
      this.prisma.eventCampaignWalkoverClaim.findMany({
        where: {
          campaignId: campaign.id,
          status: { in: ['AWARDED_WALKOVER', 'DOUBLE_FORFEIT'] },
        },
        select: { matchId: true },
      }),
      this.prisma.eventCampaignEntry.findMany({
        where: { campaignId: campaign.id },
        select: { userId: true, normalizedGameUid: true, status: true },
      }),
    ]);

    const matchesCampaignMeta = (metadata: unknown): boolean => {
      if (!metadata || typeof metadata !== 'object') return false;
      const meta = metadata as Record<string, unknown>;
      const metaCampaign =
        typeof meta.campaign === 'string' && meta.campaign.trim()
          ? meta.campaign.trim().toLowerCase()
          : typeof meta.utm_campaign === 'string' && meta.utm_campaign.trim()
            ? meta.utm_campaign.trim().toLowerCase()
            : null;
      return metaCampaign === campaignSlugLower;
    };
    const referralLogs = rawReferralLogs.filter((log) => matchesCampaignMeta(log.metadata));
    const signupLogs = rawSignupLogs.filter((log) => matchesCampaignMeta(log.metadata));

    const walkoverMatchIds = new Set(walkoverMatches.map((w) => w.matchId));
    const flagByReferred = new Map(manualFlags.map((f) => [f.referredUserId, f]));
    const entryByUser = new Map(entries.map((e) => [e.userId, e]));

    // Count duplicate normalized Game UIDs across entries for fraud detection
    const uidOwners = new Map<string, Set<string>>();
    for (const entry of entries) {
      if (!entry.normalizedGameUid) continue;
      const set = uidOwners.get(entry.normalizedGameUid) ?? new Set<string>();
      set.add(entry.userId);
      uidOwners.set(entry.normalizedGameUid, set);
    }

    const referredIds = [...new Set(referralLogs.map((r) => r.actorUserId).filter((v): v is string => Boolean(v)))];
    const completedRealMatches = referredIds.length
      ? await this.prisma.match.findMany({
          where: {
            tournamentId: campaign.tournamentId,
            status: 'COMPLETED',
            ...(walkoverMatchIds.size ? { id: { notIn: [...walkoverMatchIds] } } : {}),
            fixture: {
              OR: [
                { homeRegistration: { members: { some: { userId: { in: referredIds } } } } },
                { awayRegistration: { members: { some: { userId: { in: referredIds } } } } },
              ],
            },
          },
          select: {
            fixture: {
              select: {
                homeRegistration: { select: { members: { select: { userId: true } } } },
                awayRegistration: { select: { members: { select: { userId: true } } } },
              },
            },
          },
        })
      : [];

    const activePlayers = new Set<string>();
    for (const m of completedRealMatches) {
      for (const mem of m.fixture.homeRegistration?.members ?? []) activePlayers.add(mem.userId);
      for (const mem of m.fixture.awayRegistration?.members ?? []) activePlayers.add(mem.userId);
    }

    let eventSignups = 0;
    let verifiedActive = 0;
    let pendingOneMatch = 0;
    let blockedFraud = 0;
    const statusByReferred = new Map<string, 'VERIFIED' | 'PENDING' | 'FLAGGED' | 'BLOCKED'>();

    const referrerStats = new Map<
      string,
      { referrerUserId: string; code: string; verified: number; pending: number; flagged: number; blocked: number }
    >();

    for (const log of referralLogs) {
      const referredId = log.actorUserId;
      const referrerId = log.targetId;
      if (!referredId) continue;
      eventSignups += 1;
      const meta = (log.metadata && typeof log.metadata === 'object' ? log.metadata : {}) as Record<string, unknown>;
      const refCode = typeof meta.referralCode === 'string' ? meta.referralCode : 'PLAYER';
      const bucket = referrerStats.get(referrerId) ?? {
        referrerUserId: referrerId,
        code: refCode,
        verified: 0,
        pending: 0,
        flagged: 0,
        blocked: 0,
      };

      const manual = flagByReferred.get(referredId);
      const refEntry = entryByUser.get(referredId);
      const referrerEntry = entryByUser.get(referrerId);
      const duplicateUid =
        Boolean(refEntry?.normalizedGameUid && (uidOwners.get(refEntry.normalizedGameUid)?.size ?? 0) > 1) ||
        Boolean(
          refEntry?.normalizedGameUid &&
            referrerEntry?.normalizedGameUid &&
            refEntry.normalizedGameUid === referrerEntry.normalizedGameUid,
        );

      let computedStatus: 'VERIFIED' | 'PENDING' | 'FLAGGED' | 'BLOCKED' = 'PENDING';
      if (referredId === referrerId || manual?.status === 'BLOCKED') {
        computedStatus = 'BLOCKED';
      } else if (manual?.status === 'VERIFIED') {
        computedStatus = 'VERIFIED';
      } else if (duplicateUid || manual?.status === 'FLAGGED') {
        computedStatus = 'FLAGGED';
      } else if (activePlayers.has(referredId)) {
        computedStatus = 'VERIFIED';
      }
      statusByReferred.set(referredId, computedStatus);

      if (computedStatus === 'VERIFIED') {
        verifiedActive += 1;
        bucket.verified += 1;
      } else if (computedStatus === 'PENDING') {
        pendingOneMatch += 1;
        bucket.pending += 1;
      } else if (computedStatus === 'FLAGGED') {
        blockedFraud += 1;
        bucket.flagged += 1;
      } else {
        blockedFraud += 1;
        bucket.blocked += 1;
      }
      referrerStats.set(referrerId, bucket);
    }

    const referrerUserIds = [...referrerStats.keys()];
    const referrerUsers = referrerUserIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: referrerUserIds } },
          select: {
            id: true,
            fullName: true,
            player: { select: { playerCode: true, identity: { select: { inGameName: true } } } },
          },
        })
      : [];
    const nameMap = new Map(
      referrerUsers.map((u) => {
        const ign = u.player?.identity?.inGameName?.trim() || null;
        const code = u.player?.playerCode ?? '';
        const maskedCode = code ? `Player ••••${code.slice(-4)}` : 'Player';
        return [
          u.id,
          {
            name: viewerUserId ? (ign || u.fullName) : (ign || maskedCode),
            code,
          },
        ];
      }),
    );

    const playersLeaderboard = [...referrerStats.values()]
      .sort((a, b) => b.verified - a.verified || b.pending - a.pending)
      .slice(0, 25)
      .map((row, idx) => ({
        rank: idx + 1,
        displayName:
          nameMap.get(row.referrerUserId)?.name ||
          (viewerUserId ? row.code : `Player ••••${row.code.slice(-4)}`),
        playerCode: nameMap.get(row.referrerUserId)?.code || row.code,
        verified: row.verified,
        pending: row.pending,
        flagged: row.flagged + row.blocked,
      }));

    // Creators (UTM) tab — apply manualFlags, duplicateUid, and self-referral checks too.
    const utmMap = new Map<string, { source: string; campaign: string; signups: number; verified: number; pending: number; flagged: number }>();
    for (const log of signupLogs) {
      const meta = (log.metadata && typeof log.metadata === 'object' ? log.metadata : {}) as Record<string, unknown>;
      const source = typeof meta.source === 'string' ? meta.source.toLowerCase() : 'direct';
      const camp = typeof meta.campaign === 'string' ? meta.campaign : 'general';
      const key = `${source}::${camp}`;
      const bucket = utmMap.get(key) ?? { source, campaign: camp, signups: 0, verified: 0, pending: 0, flagged: 0 };
      bucket.signups += 1;
      const actorId = log.actorUserId;
      if (!actorId) {
        bucket.pending += 1;
      } else {
        const refStatus = statusByReferred.get(actorId);
        const manual = flagByReferred.get(actorId);
        const entry = entryByUser.get(actorId);
        const duplicateUid = Boolean(
          entry?.normalizedGameUid && (uidOwners.get(entry.normalizedGameUid)?.size ?? 0) > 1,
        );
        if (refStatus === 'BLOCKED' || refStatus === 'FLAGGED' || manual?.status === 'BLOCKED' || (manual?.status !== 'VERIFIED' && (manual?.status === 'FLAGGED' || duplicateUid))) {
          bucket.flagged += 1;
        } else if (refStatus === 'VERIFIED' || manual?.status === 'VERIFIED' || activePlayers.has(actorId)) {
          bucket.verified += 1;
        } else {
          bucket.pending += 1;
        }
      }
      utmMap.set(key, bucket);
    }

    const creators = [...utmMap.values()]
      .sort((a, b) => b.verified - a.verified || b.signups - a.signups)
      .slice(0, 20)
      .map((row, idx) => ({ rank: idx + 1, ...row }));

    const viewerPlayer = viewerUserId
      ? await this.prisma.player.findUnique({ where: { userId: viewerUserId }, select: { playerCode: true } })
      : null;

    return {
      success: true,
      data: {
        kpis: { eventSignups, verifiedActive, pendingOneMatch, blockedFraud },
        players: playersLeaderboard,
        creators,
        myReferralCode: viewerPlayer?.playerCode ?? null,
      },
      error: null,
    };
  }

  async submitWalkoverClaim(slug: string, matchId: string, userId: string, dto: SubmitWalkoverClaimDto) {
    const campaign = await this.getCampaignBySlug(slug, false);
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        fixture: {
          include: {
            homeRegistration: { include: { members: true } },
            awayRegistration: { include: { members: true } },
          },
        },
        chatMessages: {
          where: { senderUserId: userId, deletedAt: null },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { createdAt: true },
        },
        timeProposals: {
          where: {
            OR: [
              { proposedByUserId: userId },
              { confirmedByUserId: userId },
              { status: 'ACCEPTED' },
            ],
          },
          orderBy: { createdAt: 'asc' },
          select: { status: true, startsAt: true, createdAt: true, confirmedAt: true, proposedByUserId: true, confirmedByUserId: true },
        },
      },
    });
    if (!match || match.tournamentId !== campaign.tournamentId) {
      throw new NotFoundException('Match not found in this Event Cup.');
    }
    if (['COMPLETED', 'CANCELLED'].includes(match.status)) {
      throw new BadRequestException('This match is already completed or cancelled.');
    }

    const homeIds = match.fixture.homeRegistration?.members.map((m) => m.userId) ?? [];
    const awayIds = match.fixture.awayRegistration?.members.map((m) => m.userId) ?? [];
    const isHome = homeIds.includes(userId);
    const isAway = awayIds.includes(userId);
    if (!isHome && !isAway) {
      throw new ForbiddenException('Only match participants can submit a walkover claim.');
    }
    const opponentUserId = isHome ? awayIds[0] : homeIds[0];
    if (!opponentUserId) {
      throw new BadRequestException('Opponent has not been assigned yet.');
    }

    // Anti-abuse proof gate: claimant must have actually tried contacting/waiting before claiming
    const readyAt = isHome ? match.homeReadyAt : match.awayReadyAt;
    const chatAt = match.chatMessages[0]?.createdAt ?? null;
    const myProposals = match.timeProposals.filter(
      (p) => !('proposedByUserId' in p) || p.proposedByUserId === userId || p.confirmedByUserId === userId,
    );
    const proposalAt = myProposals[0]?.createdAt ?? null;
    const acceptedProposals = match.timeProposals.filter((p) => p.status === 'ACCEPTED');
    const candidates = [readyAt, chatAt, proposalAt].filter((d): d is Date => Boolean(d));
    if (candidates.length === 0) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'WALKOVER_PROOF_REQUIRED',
          message: 'Ping your opponent in Match Chat, propose a time, or tap I’m Ready before requesting a walkover.',
        },
      });
    }
    const earliestAttempt = Math.min(...candidates.map((d) => d.getTime()));
    const graceMs = Math.max(campaign.graceMinutes, 5) * 60_000;
    if (acceptedProposals.length > 0) {
      const earliestAgreed = Math.min(...acceptedProposals.map((p) => p.startsAt.getTime()));
      if (Date.now() < earliestAgreed + graceMs) {
        throw new BadRequestException({
          success: false,
          data: null,
          error: {
            code: 'GRACE_PERIOD_ACTIVE',
            message: `Please wait until ${campaign.graceMinutes} minutes after the agreed match time before requesting a walkover.`,
          },
        });
      }
    } else if (Date.now() - earliestAttempt < graceMs) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'GRACE_PERIOD_ACTIVE',
          message: `Please wait at least ${campaign.graceMinutes} minutes after contacting your opponent before requesting a walkover.`,
        },
      });
    }

    const existingPending = await this.prisma.eventCampaignWalkoverClaim.findFirst({
      where: { campaignId: campaign.id, matchId, claimantUserId: userId, status: 'PENDING' },
      select: { id: true },
    });
    if (existingPending) {
      throw new ConflictException('You already have a pending claim for this match.');
    }

    const safeShot = dto.screenshotUrl ? isSafeHttpsUrl(dto.screenshotUrl) : null;
    if (dto.screenshotUrl && !safeShot) {
      throw new BadRequestException('Screenshot proof URL must use HTTPS.');
    }

    const claim = await this.prisma.eventCampaignWalkoverClaim.create({
      data: {
        id: randomUUID(),
        campaignId: campaign.id,
        matchId,
        claimantUserId: userId,
        opponentUserId,
        kind: 'WALKOVER',
        reason: dto.reason.trim(),
        screenshotUrl: safeShot,
        status: 'PENDING',
      },
    });
    return { success: true, data: { claim }, error: null };
  }

  async submitExtensionRequest(slug: string, matchId: string, userId: string, dto: SubmitExtensionRequestDto) {
    const campaign = await this.getCampaignBySlug(slug, false);
    const entry = await this.prisma.eventCampaignEntry.findUnique({
      where: { campaignId_userId: { campaignId: campaign.id, userId } },
    });
    if (!entry) {
      throw new ForbiddenException('Join the Event Cup before requesting an extension.');
    }
    if (entry.extensionsUsed >= campaign.maxExtensionsPerPlayer) {
      throw new BadRequestException(
        `You have already used your ${campaign.maxExtensionsPerPlayer} allowed extension(s) for this Event Cup.`,
      );
    }

    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        fixture: {
          include: {
            homeRegistration: { include: { members: true } },
            awayRegistration: { include: { members: true } },
          },
        },
      },
    });
    if (!match || match.tournamentId !== campaign.tournamentId) {
      throw new NotFoundException('Match not found in this Event Cup.');
    }
    if (['COMPLETED', 'CANCELLED'].includes(match.status)) {
      throw new BadRequestException('This match is already completed or cancelled.');
    }
    const homeIds = match.fixture.homeRegistration?.members.map((m) => m.userId) ?? [];
    const awayIds = match.fixture.awayRegistration?.members.map((m) => m.userId) ?? [];
    const isHome = homeIds.includes(userId);
    const isAway = awayIds.includes(userId);
    if (!isHome && !isAway) {
      throw new ForbiddenException('Only match participants can request an extension.');
    }
    const opponentUserId = isHome ? awayIds[0] : homeIds[0];
    if (!opponentUserId) throw new BadRequestException('Opponent not assigned yet.');

    const existingPending = await this.prisma.eventCampaignWalkoverClaim.findFirst({
      where: { campaignId: campaign.id, matchId, claimantUserId: userId, status: 'PENDING' },
      select: { id: true },
    });
    if (existingPending) {
      throw new ConflictException('You already have a pending extension request for this match.');
    }

    const claim = await this.prisma.eventCampaignWalkoverClaim.create({
      data: {
        id: randomUUID(),
        campaignId: campaign.id,
        matchId,
        claimantUserId: userId,
        opponentUserId,
        kind: 'EXTENSION',
        reason: dto.reason.trim(),
        status: 'PENDING',
      },
    });
    return { success: true, data: { claim }, error: null };
  }

  // ==================== SUPER_ADMIN ONLY CONTROLS ====================

  async adminListHostLeagues(adminUserId: string) {
    await this.assertSuperAdmin(adminUserId);
    const rows = await this.prisma.league.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        code: true,
        maxMembers: true,
        _count: {
          select: {
            members: true,
            tournaments: {
              where: {
                visibility: 'PRIVATE',
                status: { not: 'CANCELLED' },
              },
            },
          },
        },
      },
    });
    const leagues = rows
      .map((row) => ({
        id: row.id,
        name: row.name,
        code: row.code,
        maxMembers: row.maxMembers,
        memberCount: row._count.members,
        privateTournamentsCount: row._count.tournaments ?? 0,
        isGlobal: row.name.trim().toUpperCase() === 'FC ARENA GLOBAL' || row.name.toUpperCase().includes('GLOBAL'),
      }))
      .sort((a, b) => Number(b.isGlobal) - Number(a.isGlobal) || a.name.localeCompare(b.name));
    return { success: true, data: { leagues }, error: null };
  }

  async adminList(adminUserId: string) {
    await this.assertSuperAdmin(adminUserId);
    const rows = await this.prisma.eventCampaign.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        tournament: {
          select: {
            id: true,
            name: true,
            code: true,
            status: true,
            mode: true,
            competitionFormat: true,
            leagueId: true,
            league: { select: { name: true } },
            startAt: true,
            endAt: true,
          },
        },
        _count: {
          select: {
            alertOptIns: true,
            walkoverClaims: { where: { status: 'PENDING' } },
          },
        },
      },
    });
    const campaigns = await Promise.all(
      rows.map(async (row) => {
        const [counts, ballonSeason, fixtureCount, completedMatchesCount, fantasyFixtureRefs, fantasyAssetRefs] =
          await Promise.all([
            this.entryCounts(row.id),
            this.findLinkedBallonSeason(row.tournament.leagueId, row.tournament.id),
            this.prisma.fixture.count({ where: { tournamentId: row.tournamentId } }),
            this.prisma.match.count({ where: { tournamentId: row.tournamentId, status: 'COMPLETED' } }),
            this.prisma.fantasyRoundFixture.count({ where: { fixture: { tournamentId: row.tournamentId } } }),
            this.prisma.fantasyAsset.count({ where: { registration: { tournamentId: row.tournamentId } } }),
          ]);
        let deleteBlockReason: string | null = null;
        if (row.status === 'LIVE') {
          deleteBlockReason = 'Cannot delete a LIVE Event Cup. Complete or archive it instead.';
        } else if (completedMatchesCount > 0) {
          deleteBlockReason = `${completedMatchesCount} verified match(es) already played. Archive instead to protect match history.`;
        } else if (fantasyFixtureRefs > 0 || fantasyAssetRefs > 0) {
          deleteBlockReason = 'Linked to a Fantasy contest. Archive instead.';
        }
        return {
          ...this.serializeCampaignSummary(row, { ...counts, optedIn: row._count.alertOptIns, ballonSeason }),
          whatsappGroupUrl: safeWhatsappGroupUrl(row.whatsappGroupUrl),
          pendingClaimsCount: row._count.walkoverClaims,
          fixtureCount,
          completedMatchesCount,
          canDelete: deleteBlockReason === null,
          deleteBlockReason,
        };
      }),
    );
    return { success: true, data: { campaigns }, error: null };
  }

  async adminCreate(adminUserId: string, dto: CreateEventCampaignDto) {
    await this.assertSuperAdmin(adminUserId);

    const targetLeague = await this.resolveHostLeague(dto.leagueId);

    if (!targetLeague) {
      throw new BadRequestException('Create an official FC ARENA community league (e.g. FC ARENA GLOBAL) first before creating an Event Cup.');
    }

    const baseSlug = (dto.slug?.trim().toLowerCase() || slugifyCampaign(dto.name));
    const slugTaken = await this.prisma.eventCampaign.findUnique({ where: { slug: baseSlug }, select: { id: true } });
    const slug = slugTaken ? `${baseSlug}-${Date.now().toString(36).slice(-4)}` : baseSlug;
    const tCode = `EC-${slug.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 10)}-${randomBytes(2).toString('hex').toUpperCase()}`;

    const safeSponsorUrl = dto.sponsorUrl ? isSafeHttpsUrl(dto.sponsorUrl) : null;
    if (dto.sponsorUrl && !safeSponsorUrl) {
      throw new BadRequestException('Sponsor URL must be a valid HTTPS URL.');
    }
    const safeBannerUrl = dto.bannerImageUrl ? isSafeHttpsUrl(dto.bannerImageUrl) : null;
    if (dto.bannerImageUrl && !safeBannerUrl) {
      throw new BadRequestException('Banner image URL must be a valid HTTPS URL.');
    }
    const whatsappGroupUrl = normalizeWhatsappGroupUrl(dto.whatsappGroupUrl);
    const slotCap = dto.slotCap ?? 32;
    const windowHours = dto.matchWindowHours ?? 24;
    const registrationDeadlineAt = dto.registrationDeadlineAt ? new Date(dto.registrationDeadlineAt) : null;
    const startAt = dto.startAt ? new Date(dto.startAt) : null;
    const endAt = dto.endAt ? new Date(dto.endAt) : null;
    const dateError = validateEventScheduleDates({ registrationDeadlineAt, startAt, endAt });
    if (dateError) {
      throw new BadRequestException(dateError);
    }
    const shape = resolveCompetitionShape(
      dto.competitionFormat,
      dto.legType,
      dto.qualifiersPerGroup,
    );
    const campaignStatus = dto.status ?? 'DRAFT';
    const tourneyStatus =
      campaignStatus === 'OPEN'
        ? 'REGISTRATION_OPEN'
        : campaignStatus === 'LIVE'
          ? 'ACTIVE'
          : campaignStatus === 'COMPLETED'
            ? 'COMPLETED'
            : 'DRAFT';

    const created = await this.prisma.$transaction(async (tx) => {
      const tournament = await tx.tournament.create({
        data: {
          id: randomUUID(),
          leagueId: targetLeague.id,
          createdByUserId: adminUserId,
          name: dto.name.trim(),
          code: tCode,
          description: dto.editionLabel ?? 'Official Free-to-Play Monthly Event Cup',
          mode: 'SOLO',
          format: shape.format,
          competitionFormat: shape.competitionFormat,
          groupMode: shape.groupMode,
          legType: shape.legType,
          visibility: 'PUBLIC',
          registrationMode: 'ADMIN_ONLY',
          teamSize: 1,
          maxEntries: slotCap,
          qualifiersPerGroup: shape.qualifiersPerGroup,
          status: tourneyStatus,
          resultDeadlineHours: windowHours,
          registrationOpenedAt: campaignStatus === 'OPEN' ? new Date() : null,
          startAt,
          endAt,
        },
        select: { id: true, name: true, code: true, status: true, mode: true, competitionFormat: true, leagueId: true, league: { select: { name: true } }, startAt: true, endAt: true },
      });

      const campaign = await tx.eventCampaign.create({
        data: {
          id: randomUUID(),
          tournamentId: tournament.id,
          createdByUserId: adminUserId,
          slug,
          editionLabel: dto.editionLabel?.trim() || 'Season 1 · Solo',
          theme: dto.theme ?? 'TOTS',
          status: campaignStatus,
          slotCap,
          registrationDeadlineAt,
          windowStartHourIst: dto.windowStartHourIst ?? 7,
          matchWindowHours: windowHours,
          graceMinutes: dto.graceMinutes ?? 15,
          walkoverScore: dto.walkoverScore ?? 3,
          maxExtensionsPerPlayer: dto.maxExtensionsPerPlayer ?? 1,
          firstPrize: dto.firstPrize?.trim() || 'Star Pass',
          secondPrize: dto.secondPrize?.trim() || 'Google Play Redeem Code',
          topReferrerPrize: dto.topReferrerPrize?.trim() || 'Mini Code + Exclusive Legend Frame',
          semiFinalistPerk: dto.semiFinalistPerk?.trim() || null,
          safetyNotice: dto.safetyNotice?.trim() || DEFAULT_SAFETY_NOTICE,
          disclaimerText: dto.disclaimerText?.trim() || DEFAULT_DISCLAIMER,
          sponsorEnabled: dto.sponsorEnabled ?? false,
          sponsorName: dto.sponsorName?.trim() || null,
          sponsorUrl: safeSponsorUrl,
          timelineJson: buildEventTimeline(shape.formatLabel, shape.competitionFormat, {
            registrationDeadlineAt,
            startAt,
            endAt,
          }) as unknown as Prisma.InputJsonValue,
          popupEnabled: dto.popupEnabled ?? false,
          bannerImageUrl: safeBannerUrl,
          whatsappGroupUrl,
        },
      });
      return { ...campaign, tournament };
    });

    await this.invalidatePublicCache();
    return {
      success: true,
      data: {
        campaign: {
          ...this.serializeCampaignSummary(created, { confirmed: 0, waitlisted: 0, optedIn: 0 }),
          whatsappGroupUrl: safeWhatsappGroupUrl(created.whatsappGroupUrl),
          fixtureCount: 0,
          completedMatchesCount: 0,
          canDelete: true,
          deleteBlockReason: null,
        },
      },
      error: null,
    };
  }

  async adminUpdate(adminUserId: string, id: string, dto: UpdateEventCampaignDto) {
    await this.assertSuperAdmin(adminUserId);
    const existing = await this.prisma.eventCampaign.findUnique({
      where: { id },
      include: { tournament: true },
    });
    if (!existing) throw new NotFoundException('Event Cup campaign not found.');

    const nextWhatsappGroupUrl =
      dto.whatsappGroupUrl !== undefined
        ? normalizeWhatsappGroupUrl(dto.whatsappGroupUrl)
        : undefined;
    let nextSponsorUrl: string | null | undefined;
    if (dto.sponsorUrl !== undefined) {
      nextSponsorUrl = dto.sponsorUrl ? isSafeHttpsUrl(dto.sponsorUrl) : null;
      if (dto.sponsorUrl && !nextSponsorUrl) {
        throw new BadRequestException('Sponsor URL must be a valid HTTPS URL.');
      }
    }
    let nextBannerUrl: string | null | undefined;
    if (dto.bannerImageUrl !== undefined) {
      nextBannerUrl = dto.bannerImageUrl ? isSafeHttpsUrl(dto.bannerImageUrl) : null;
      if (dto.bannerImageUrl && !nextBannerUrl) {
        throw new BadRequestException('Banner image URL must be a valid HTTPS URL.');
      }
    }

    const nextShape =
      dto.competitionFormat !== undefined || dto.legType !== undefined || dto.qualifiersPerGroup !== undefined
        ? resolveCompetitionShape(
            dto.competitionFormat ?? existing.tournament.competitionFormat,
            dto.legType ?? existing.tournament.legType,
            dto.qualifiersPerGroup ?? existing.tournament.qualifiersPerGroup,
          )
        : null;

    const nextRegDeadline =
      dto.registrationDeadlineAt !== undefined
        ? dto.registrationDeadlineAt
          ? new Date(dto.registrationDeadlineAt)
          : null
        : existing.registrationDeadlineAt;
    const nextStartAt =
      dto.startAt !== undefined
        ? dto.startAt
          ? new Date(dto.startAt)
          : null
        : existing.tournament.startAt;
    const nextEndAt =
      dto.endAt !== undefined
        ? dto.endAt
          ? new Date(dto.endAt)
          : null
        : existing.tournament.endAt;
    const datesChanged =
      dto.registrationDeadlineAt !== undefined || dto.startAt !== undefined || dto.endAt !== undefined;
    if (datesChanged) {
      const dateError = validateEventScheduleDates({
        registrationDeadlineAt: nextRegDeadline,
        startAt: nextStartAt,
        endAt: nextEndAt,
      });
      if (dateError) throw new BadRequestException(dateError);
    }

    const timelineShape = nextShape ?? resolveCompetitionShape(
      existing.tournament.competitionFormat,
      existing.tournament.legType,
      existing.tournament.qualifiersPerGroup,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<LockedCampaignRow[]>(Prisma.sql`
        SELECT id, "tournamentId", slug, status, "slotCap", "registrationDeadlineAt", "whatsappGroupUrl"
        FROM "event_campaigns"
        WHERE id = ${id}::uuid
        FOR UPDATE
      `);
      const locked = lockedRows[0];
      if (!locked) throw new NotFoundException('Event Cup campaign not found.');

      const currentStatus = locked.status;
      if (dto.status !== undefined) {
        const allowedTransitions: Record<string, string[]> = {
          DRAFT: ['DRAFT', 'OPEN', 'LIVE', 'COMPLETED', 'ARCHIVED'],
          OPEN: ['OPEN', 'DRAFT', 'LIVE', 'COMPLETED', 'ARCHIVED'],
          LIVE: ['LIVE', 'COMPLETED', 'ARCHIVED'],
          COMPLETED: ['COMPLETED', 'ARCHIVED'],
          ARCHIVED: ['ARCHIVED'],
        };
        const allowed = allowedTransitions[currentStatus] ?? [];
        if (!allowed.includes(dto.status)) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'INVALID_EVENT_STATUS_TRANSITION',
              message: `Cannot move Event Cup from ${currentStatus} to ${dto.status}.`,
            },
          });
        }
        if (currentStatus === 'OPEN' && dto.status === 'DRAFT') {
          const regCount = await tx.eventCampaignEntry.count({
            where: { campaignId: id, status: { in: ['CONFIRMED', 'WAITLISTED'] } },
          });
          if (regCount > 0) {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code: 'EVENT_HAS_REGISTRATIONS',
                message: 'Cannot revert Event Cup to DRAFT after players have registered.',
              },
            });
          }
        }
      }

      const confirmedCount = await tx.eventCampaignEntry.count({
        where: { campaignId: id, status: 'CONFIRMED' },
      });
      if (dto.slotCap !== undefined && dto.slotCap < confirmedCount) {
        throw new BadRequestException({
          success: false,
          data: null,
          error: {
            code: 'SLOT_CAP_BELOW_CONFIRMED_COUNT',
            message: `Slot cap (${dto.slotCap}) cannot be lower than confirmed players (${confirmedCount}).`,
          },
        });
      }

      if (nextShape && nextShape.competitionFormat !== existing.tournament.competitionFormat) {
        const fixtureCount = await tx.fixture.count({ where: { tournamentId: locked.tournamentId } });
        if (fixtureCount > 0) {
          throw new ConflictException('Cannot change competition format after fixtures are generated.');
        }
      }

      if (
        dto.name ||
        dto.slotCap !== undefined ||
        dto.status ||
        dto.matchWindowHours !== undefined ||
        dto.startAt !== undefined ||
        dto.endAt !== undefined ||
        nextShape
      ) {
        const nextStatus = dto.status
          ? dto.status === 'OPEN'
            ? 'REGISTRATION_OPEN'
            : dto.status === 'LIVE'
              ? 'ACTIVE'
              : dto.status === 'COMPLETED'
                ? 'COMPLETED'
                : dto.status === 'ARCHIVED'
                  ? 'CANCELLED'
                  : 'DRAFT'
          : undefined;
        await tx.tournament.update({
          where: { id: locked.tournamentId },
          data: {
            ...(dto.name ? { name: dto.name.trim() } : {}),
            ...(dto.slotCap !== undefined ? { maxEntries: dto.slotCap } : {}),
            ...(dto.matchWindowHours !== undefined ? { resultDeadlineHours: dto.matchWindowHours } : {}),
            ...(dto.startAt !== undefined ? { startAt: nextStartAt } : {}),
            ...(dto.endAt !== undefined ? { endAt: nextEndAt } : {}),
            ...(nextStatus ? { status: nextStatus } : {}),
            ...(currentStatus === 'DRAFT' && dto.status === 'OPEN' ? { registrationOpenedAt: new Date() } : {}),
            ...(nextShape
              ? {
                  format: nextShape.format,
                  competitionFormat: nextShape.competitionFormat,
                  groupMode: nextShape.groupMode,
                  legType: nextShape.legType,
                  qualifiersPerGroup: nextShape.qualifiersPerGroup,
                }
              : {}),
          },
        });
      }

      const savedCampaign = await tx.eventCampaign.update({
        where: { id },
        data: {
          ...(nextShape || datesChanged
            ? {
                timelineJson: buildEventTimeline(
                  timelineShape.formatLabel,
                  timelineShape.competitionFormat,
                  {
                    registrationDeadlineAt: nextRegDeadline,
                    startAt: nextStartAt,
                    endAt: nextEndAt,
                  },
                ) as unknown as Prisma.InputJsonValue,
              }
            : {}),
          ...(dto.editionLabel !== undefined ? { editionLabel: dto.editionLabel.trim() } : {}),
          ...(dto.theme !== undefined ? { theme: dto.theme } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.slotCap !== undefined ? { slotCap: dto.slotCap } : {}),
          ...(dto.registrationDeadlineAt !== undefined ? { registrationDeadlineAt: nextRegDeadline } : {}),
          ...(dto.windowStartHourIst !== undefined ? { windowStartHourIst: dto.windowStartHourIst } : {}),
          ...(dto.matchWindowHours !== undefined ? { matchWindowHours: dto.matchWindowHours } : {}),
          ...(dto.graceMinutes !== undefined ? { graceMinutes: dto.graceMinutes } : {}),
          ...(dto.walkoverScore !== undefined ? { walkoverScore: dto.walkoverScore } : {}),
          ...(dto.maxExtensionsPerPlayer !== undefined ? { maxExtensionsPerPlayer: dto.maxExtensionsPerPlayer } : {}),
          ...(dto.firstPrize !== undefined ? { firstPrize: dto.firstPrize.trim() } : {}),
          ...(dto.secondPrize !== undefined ? { secondPrize: dto.secondPrize.trim() } : {}),
          ...(dto.topReferrerPrize !== undefined ? { topReferrerPrize: dto.topReferrerPrize.trim() } : {}),
          ...(dto.semiFinalistPerk !== undefined ? { semiFinalistPerk: dto.semiFinalistPerk?.trim() || null } : {}),
          ...(dto.safetyNotice !== undefined ? { safetyNotice: dto.safetyNotice.trim() } : {}),
          ...(dto.disclaimerText !== undefined ? { disclaimerText: dto.disclaimerText.trim() } : {}),
          ...(dto.sponsorEnabled !== undefined ? { sponsorEnabled: dto.sponsorEnabled } : {}),
          ...(dto.sponsorName !== undefined ? { sponsorName: dto.sponsorName?.trim() || null } : {}),
          ...(nextSponsorUrl !== undefined ? { sponsorUrl: nextSponsorUrl } : {}),
          ...(dto.popupEnabled !== undefined ? { popupEnabled: dto.popupEnabled } : {}),
          ...(dto.bumpPopupVersion ? { popupVersion: { increment: 1 } } : {}),
          ...(nextBannerUrl !== undefined ? { bannerImageUrl: nextBannerUrl } : {}),
          ...(nextWhatsappGroupUrl !== undefined
            ? { whatsappGroupUrl: nextWhatsappGroupUrl }
            : {}),
        },
        include: {
          tournament: {
            select: { id: true, name: true, code: true, status: true, mode: true, competitionFormat: true, leagueId: true, league: { select: { name: true } }, startAt: true, endAt: true },
          },
        },
      });

      // Auto-promote FIFO waitlisted entries whenever slotCap increases.
      const prevCap = typeof locked.slotCap === 'number' ? locked.slotCap : existing.slotCap;
      if (dto.slotCap !== undefined && dto.slotCap > prevCap && dto.slotCap > confirmedCount) {
        const availableSeats = dto.slotCap - confirmedCount;
        const toPromote = await tx.eventCampaignEntry.findMany({
          where: { campaignId: id, status: 'WAITLISTED' },
          orderBy: [{ waitlistOrder: 'asc' }, { joinedAt: 'asc' }],
          take: availableSeats,
        });
        if (toPromote.length > 0) {
          const usedSlots = await tx.eventCampaignEntry.findMany({
            where: { campaignId: id, status: 'CONFIRMED', slotNumber: { not: null } },
            select: { slotNumber: true },
          });
          const taken = new Set(usedSlots.map((r) => r.slotNumber!));
          let nextSlot = 1;
          for (const waitlisted of toPromote) {
            while (taken.has(nextSlot)) nextSlot += 1;
            taken.add(nextSlot);
            await tx.eventCampaignEntry.update({
              where: { id: waitlisted.id },
              data: {
                status: 'CONFIRMED',
                slotNumber: nextSlot,
                waitlistOrder: null,
                promotedAt: new Date(),
              },
            });
            await tx.tournamentRegistration.update({
              where: { id: waitlisted.registrationId },
              data: { status: 'APPROVED', sortOrder: nextSlot },
            });
            await this.ensureHostLeagueMembership(tx, savedCampaign.tournament.leagueId, waitlisted.userId);
            const promotedDedupeKey = `event-cup:promoted:${id}:${waitlisted.userId}:${waitlisted.id}`;
            await tx.notification.upsert({
              where: { dedupeKey: promotedDedupeKey },
              create: {
                id: randomUUID(),
                userId: waitlisted.userId,
                type: 'TOURNAMENT_APPLICATION_APPROVED',
                title: `You got Slot #${nextSlot}!`,
                message: 'More slots opened up and you were auto-promoted from the waitlist.',
                href: '/event-cup',
                entityType: 'EventCampaign',
                entityId: id,
                dedupeKey: promotedDedupeKey,
                eventAt: new Date(),
              },
              update: {},
            });
          }
          const remaining = await tx.eventCampaignEntry.findMany({
            where: { campaignId: id, status: 'WAITLISTED' },
            orderBy: [{ waitlistOrder: 'asc' }, { joinedAt: 'asc' }],
            select: { id: true },
          });
          for (let i = 0; i < remaining.length; i += 1) {
            await tx.eventCampaignEntry.update({
              where: { id: remaining[i].id },
              data: { waitlistOrder: i + 1 },
            });
          }
        }
      }

      return savedCampaign;
    });

    await this.invalidatePublicCache();
    const counts = await this.entryCounts(id);
    return {
      success: true,
      data: {
        campaign: {
          ...this.serializeCampaignSummary(updated, counts),
          whatsappGroupUrl: safeWhatsappGroupUrl(updated.whatsappGroupUrl),
        },
      },
      error: null,
    };
  }

  async adminDelete(adminUserId: string, id: string) {
    await this.assertSuperAdmin(adminUserId);
    const outcome = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; tournamentId: string; slug: string; status: string }>
      >(Prisma.sql`
        SELECT id, "tournamentId", slug, status
        FROM "event_campaigns"
        WHERE id = ${id}::uuid
        FOR UPDATE
      `);
      const campaign = locked[0];
      if (!campaign) {
        throw new NotFoundException('Event Cup campaign not found.');
      }

      const [
        tournament,
        completedMatchesCount,
        fixtureCount,
        confirmedCount,
        waitlistCount,
        fantasyFixtureRefs,
        fantasyAssetRefs,
      ] = await Promise.all([
        tx.tournament.findUnique({
          where: { id: campaign.tournamentId },
          select: { id: true, name: true, code: true },
        }),
        tx.match.count({
          where: { tournamentId: campaign.tournamentId, status: 'COMPLETED' },
        }),
        tx.fixture.count({
          where: { tournamentId: campaign.tournamentId },
        }),
        tx.eventCampaignEntry.count({
          where: { campaignId: campaign.id, status: 'CONFIRMED' },
        }),
        tx.eventCampaignEntry.count({
          where: { campaignId: campaign.id, status: 'WAITLISTED' },
        }),
        tx.fantasyRoundFixture.count({
          where: { fixture: { tournamentId: campaign.tournamentId } },
        }),
        tx.fantasyAsset.count({
          where: { registration: { tournamentId: campaign.tournamentId } },
        }),
      ]);

      if (campaign.status === 'LIVE') {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'EVENT_CUP_LIVE_CANNOT_DELETE',
            message: 'Cannot delete a LIVE Event Cup. Complete or archive it instead.',
          },
        });
      }
      if (completedMatchesCount > 0) {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'EVENT_CUP_HAS_VERIFIED_MATCHES',
            message: `Cannot delete after ${completedMatchesCount} verified match(es) have been played. Archive this Event Cup instead to keep match history intact.`,
          },
        });
      }
      if (fantasyFixtureRefs > 0 || fantasyAssetRefs > 0) {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'EVENT_CUP_LINKED_TO_FANTASY',
            message: 'This Event Cup is linked to a Fantasy contest. Archive it instead.',
          },
        });
      }

      const [registrationRows, fixtureRows] = await Promise.all([
        typeof tx.tournamentRegistration?.findMany === 'function'
          ? tx.tournamentRegistration.findMany({
              where: { tournamentId: campaign.tournamentId },
              select: { id: true },
            })
          : Promise.resolve([]),
        typeof tx.fixture?.findMany === 'function'
          ? tx.fixture.findMany({
              where: { tournamentId: campaign.tournamentId },
              select: { id: true },
            })
          : Promise.resolve([]),
      ]);
      const registrationIds = registrationRows.map((row) => row.id);
      const fixtureIds = fixtureRows.map((row) => row.id);

      await tx.notification.deleteMany({
        where: {
          OR: [
            { entityType: 'EventCampaign', entityId: campaign.id },
            { entityType: 'Tournament', entityId: campaign.tournamentId },
            ...(registrationIds.length > 0
              ? [{ entityType: 'TournamentRegistration', entityId: { in: registrationIds } }]
              : []),
            ...(fixtureIds.length > 0
              ? [{ entityType: 'Fixture', entityId: { in: fixtureIds } }]
              : []),
          ],
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          action: 'EVENT_CUP_DELETED',
          targetType: 'EVENT_CAMPAIGN',
          targetId: campaign.id,
          metadata: {
            tournamentId: campaign.tournamentId,
            tournamentCode: tournament?.code ?? null,
            name: tournament?.name ?? campaign.slug,
            slug: campaign.slug,
            previousStatus: campaign.status,
            removedConfirmedCount: confirmedCount,
            removedWaitlistCount: waitlistCount,
            removedFixtureCount: fixtureCount,
          },
        },
      });

      // Cascades event_campaigns, entries, registrations, groups, fixtures & unplayed matches.
      await tx.tournament.delete({ where: { id: campaign.tournamentId } });

      return {
        deletedId: campaign.id,
        slug: campaign.slug,
        name: tournament?.name ?? campaign.slug,
        removedConfirmedCount: confirmedCount,
        removedWaitlistCount: waitlistCount,
        removedFixtureCount: fixtureCount,
      };
    });

    await this.invalidatePublicCache();
    return { success: true, data: outcome, error: null };
  }

  async adminCloseRegistration(adminUserId: string, id: string) {
    await this.assertSuperAdmin(adminUserId);
    const existing = await this.prisma.eventCampaign.findUnique({
      where: { id },
      include: { tournament: { select: { id: true, status: true } } },
    });
    if (!existing) throw new NotFoundException('Event Cup campaign not found.');
    if (existing.status !== 'OPEN') {
      throw new BadRequestException('Only an OPEN Event Cup can close registration for the draw.');
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.tournament.update({
        where: { id: existing.tournamentId },
        data: { status: 'REGISTRATION_CLOSED' },
      });
      return tx.eventCampaign.findUniqueOrThrow({
        where: { id },
        include: {
          tournament: {
            select: { id: true, name: true, code: true, status: true, mode: true, competitionFormat: true, leagueId: true, league: { select: { name: true } }, startAt: true, endAt: true },
          },
        },
      });
    });
    await this.invalidatePublicCache();
    const counts = await this.entryCounts(id);
    return {
      success: true,
      data: {
        campaign: {
          ...this.serializeCampaignSummary(updated, counts),
          whatsappGroupUrl: safeWhatsappGroupUrl(updated.whatsappGroupUrl),
        },
      },
      error: null,
    };
  }

  async adminListEntries(adminUserId: string, id: string, status?: string, q?: string) {
    await this.assertSuperAdmin(adminUserId);
    const campaign = await this.prisma.eventCampaign.findUnique({
      where: { id },
      select: { id: true, slotCap: true },
    });
    if (!campaign) throw new NotFoundException('Event Cup campaign not found.');

    const allowedStatuses = new Set(['CONFIRMED', 'WAITLISTED', 'WITHDRAWN', 'DISQUALIFIED']);
    const normalizedStatus = status?.trim().toUpperCase();
    const filterStatus =
      normalizedStatus && normalizedStatus !== 'ALL' && allowedStatuses.has(normalizedStatus)
        ? normalizedStatus
        : undefined;

    const rows = await this.prisma.eventCampaignEntry.findMany({
      where: {
        campaignId: id,
        ...(filterStatus ? { status: filterStatus } : {}),
      },
      orderBy: [
        { slotNumber: 'asc' },
        { waitlistOrder: 'asc' },
        { joinedAt: 'asc' },
      ],
      take: 1024,
      include: {
        registration: {
          select: {
            entryName: true,
            status: true,
            group: { select: { id: true, name: true } },
          },
        },
        user: {
          select: {
            fullName: true,
            player: {
              select: {
                playerCode: true,
                identity: { select: { inGameName: true, isVerified: true } },
              },
            },
          },
        },
      },
    });

    const query = q?.trim().toLowerCase() || '';
    const entries = rows
      .map((row) => ({
        id: row.id,
        userId: row.userId,
        status: row.status,
        registrationStatus: row.registration.status,
        slotNumber: row.slotNumber,
        waitlistOrder: row.waitlistOrder,
        displayName:
          row.registration.entryName ||
          row.user.player?.identity?.inGameName ||
          row.user.fullName,
        playerCode: row.user.player?.playerCode ?? null,
        maskedGameUid: row.maskedGameUid,
        groupName: row.registration.group?.name ?? null,
        isVerified: row.user.player?.identity?.isVerified ?? false,
        noShowCount: row.noShowCount,
        extensionsUsed: row.extensionsUsed,
        joinedAt: row.joinedAt.toISOString(),
        promotedAt: row.promotedAt?.toISOString() ?? null,
        withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
      }))
      .filter((row) => {
        if (!query) return true;
        return (
          row.displayName.toLowerCase().includes(query) ||
          (row.playerCode?.toLowerCase().includes(query) ?? false) ||
          (row.groupName?.toLowerCase().includes(query) ?? false) ||
          (row.maskedGameUid?.toLowerCase().includes(query) ?? false) ||
          String(row.slotNumber ?? '').includes(query)
        );
      });

    const counts = await this.entryCounts(id);
    return {
      success: true,
      data: { entries, counts, slotCap: campaign.slotCap },
      error: null,
    };
  }

  async adminRemoveEntry(
    adminUserId: string,
    campaignId: string,
    entryId: string,
    dto: AdminRemoveEventEntryDto,
  ) {
    await this.assertSuperAdmin(adminUserId);
    const outcome = await this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<LockedCampaignRow[]>(Prisma.sql`
        SELECT id, "tournamentId", slug, status, "slotCap", "registrationDeadlineAt"
        FROM "event_campaigns"
        WHERE id = ${campaignId}::uuid
        FOR UPDATE
      `);
      const campaign = lockedRows[0];
      if (!campaign) throw new NotFoundException('Event Cup campaign not found.');

      const entry = await tx.eventCampaignEntry.findFirst({
        where: { id: entryId, campaignId },
      });
      if (!entry) throw new NotFoundException('Entry not found in this Event Cup.');
      if (!['CONFIRMED', 'WAITLISTED'].includes(entry.status)) {
        throw new BadRequestException('This entry is already inactive.');
      }

      const freedSlot = entry.status === 'CONFIRMED' ? entry.slotNumber : null;
      await tx.eventCampaignEntry.update({
        where: { id: entry.id },
        data: {
          status: dto.status,
          slotNumber: null,
          waitlistOrder: null,
          withdrawnAt: new Date(),
        },
      });
      await tx.tournamentRegistration.update({
        where: { id: entry.registrationId },
        data: { status: 'WITHDRAWN' },
      });

      let promotedUserId: string | null = null;
      const linkedTournament = typeof tx.tournament?.findUnique === 'function'
        ? await tx.tournament.findUnique({
            where: { id: campaign.tournamentId },
            select: { status: true, leagueId: true },
          })
        : null;
      if (
        freedSlot !== null &&
        campaign.status === 'OPEN' &&
        linkedTournament?.status === 'REGISTRATION_OPEN'
      ) {
        const nextWaitlisted = await tx.eventCampaignEntry.findFirst({
          where: { campaignId, status: 'WAITLISTED' },
          orderBy: [{ waitlistOrder: 'asc' }, { joinedAt: 'asc' }],
        });
        if (nextWaitlisted) {
          await tx.eventCampaignEntry.update({
            where: { id: nextWaitlisted.id },
            data: {
              status: 'CONFIRMED',
              slotNumber: freedSlot,
              waitlistOrder: null,
              promotedAt: new Date(),
            },
          });
          await tx.tournamentRegistration.update({
            where: { id: nextWaitlisted.registrationId },
            data: { status: 'APPROVED', sortOrder: freedSlot },
          });
          await this.ensureHostLeagueMembership(tx, linkedTournament.leagueId, nextWaitlisted.userId);
          promotedUserId = nextWaitlisted.userId;

          const promotedDedupeKey = `event-cup:promoted:${campaignId}:${nextWaitlisted.userId}:${nextWaitlisted.id}`;
          await tx.notification.upsert({
            where: { dedupeKey: promotedDedupeKey },
            create: {
              id: randomUUID(),
              userId: nextWaitlisted.userId,
              type: 'TOURNAMENT_APPLICATION_APPROVED',
              title: `You got Slot #${freedSlot}!`,
              message: 'A slot opened up and you were auto-promoted from the waitlist.',
              href: '/event-cup',
              entityType: 'EventCampaign',
              entityId: campaignId,
              dedupeKey: promotedDedupeKey,
              eventAt: new Date(),
            },
            update: {},
          });
        }
      }

      const remaining = await tx.eventCampaignEntry.findMany({
        where: { campaignId, status: 'WAITLISTED' },
        orderBy: [{ waitlistOrder: 'asc' }, { joinedAt: 'asc' }],
        select: { id: true },
      });
      for (let i = 0; i < remaining.length; i += 1) {
        await tx.eventCampaignEntry.update({
          where: { id: remaining[i].id },
          data: { waitlistOrder: i + 1 },
        });
      }

      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          action: `EVENT_CUP_ENTRY_${dto.status}`,
          targetType: 'EVENT_CAMPAIGN_ENTRY',
          targetId: entry.id,
          metadata: {
            campaignId,
            userId: entry.userId,
            freedSlot,
            promotedUserId,
            reason: dto.reason?.trim() || null,
          },
        },
      });

      return { removedEntryId: entry.id, status: dto.status, freedSlot, promotedUserId };
    });

    await this.invalidatePublicCache();
    const counts = await this.entryCounts(campaignId);
    return { success: true, data: { ...outcome, counts }, error: null };
  }

  async adminPublishProof(adminUserId: string, id: string, dto: PublishEventProofDto) {
    await this.assertSuperAdmin(adminUserId);
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.eventCampaign.findUnique({ where: { id }, select: { tournamentId: true, status: true } });
      if (!existing) throw new NotFoundException('Event Cup campaign not found.');
      if (existing.status === 'DRAFT' || existing.status === 'ARCHIVED') {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'INVALID_EVENT_STATUS_TRANSITION',
            message: `Cannot publish prize proof for an Event Cup in ${existing.status} status.`,
          },
        });
      }
      await tx.tournament.update({
        where: { id: existing.tournamentId },
        data: { status: 'COMPLETED' },
      });
      return tx.eventCampaign.update({
        where: { id },
        data: {
          status: 'COMPLETED',
          winnerName: dto.winnerName.trim(),
          winnerPlayerCode: dto.winnerPlayerCode?.trim().toUpperCase() || null,
          finalScoreLabel: dto.finalScoreLabel?.trim() || null,
          prizeRefId: dto.prizeRefId.trim(),
          prizeDeliveredAt: dto.prizeDeliveredAt ? new Date(dto.prizeDeliveredAt) : new Date(),
          proofVerifiedAt: new Date(),
          proofNote: dto.proofNote?.trim() || null,
        },
        include: {
          tournament: {
            select: { id: true, name: true, code: true, status: true, mode: true, competitionFormat: true, leagueId: true, league: { select: { name: true } }, startAt: true, endAt: true },
          },
        },
      });
    });
    await this.invalidatePublicCache();
    const counts = await this.entryCounts(id);
    return {
      success: true,
      data: {
        campaign: {
          ...this.serializeCampaignSummary(updated, counts),
          whatsappGroupUrl: safeWhatsappGroupUrl(updated.whatsappGroupUrl),
        },
      },
      error: null,
    };
  }

  async adminBroadcastAlert(adminUserId: string, id: string, dto: BroadcastEventAlertDto) {
    await this.assertSuperAdmin(adminUserId);
    const campaign = await this.prisma.eventCampaign.findUnique({ where: { id } });
    if (!campaign) throw new NotFoundException('Event Cup campaign not found.');

    const audience = dto.audience ?? 'ALL_OPT_IN';
    let targetIds: string[] = [];
    if (audience === 'ALL_OPT_IN') {
      const optIns = await this.prisma.eventCampaignAlertOptIn.findMany({
        where: { topic: 'NEXT_EVENT_CUP', user: { status: 'ACTIVE' } },
        select: { userId: true },
      });
      targetIds = optIns.map((o) => o.userId);
    } else if (audience === 'REGISTERED_ONLY') {
      const regs = await this.prisma.eventCampaignEntry.findMany({
        where: { campaignId: id, status: { in: ['CONFIRMED', 'WAITLISTED'] }, user: { status: 'ACTIVE' } },
        select: { userId: true },
      });
      targetIds = regs.map((r) => r.userId);
    } else {
      const users = await this.prisma.user.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true },
      });
      targetIds = users.map((u) => u.id);
    }

    const uniqueIds = [...new Set(targetIds)];
    const batchKey = Date.now();
    if (uniqueIds.length) {
      await this.prisma.notification.createMany({
        data: uniqueIds.map((uid) => ({
          id: randomUUID(),
          userId: uid,
          type: 'ANNOUNCEMENT_PUBLISHED',
          title: dto.title.trim(),
          message: dto.message.trim(),
          href: `/event-cup?slug=${encodeURIComponent(campaign.slug)}`,
          entityType: 'EventCampaign',
          entityId: campaign.id,
          dedupeKey: `event-cup:alert:${id}:${uid}:${batchKey}`,
          eventAt: new Date(),
        })),
        skipDuplicates: true,
      });
    }
    if (typeof this.prisma.auditLog?.create === 'function') {
      await this.prisma.auditLog.create({
        data: {
          actorUserId: adminUserId,
          action: 'EVENT_CUP_BROADCAST_SENT',
          targetType: 'EVENT_CAMPAIGN',
          targetId: id,
          metadata: {
            audience,
            notifiedCount: uniqueIds.length,
            title: dto.title.trim(),
          },
        },
      });
    }
    return { success: true, data: { notifiedCount: uniqueIds.length }, error: null };
  }

  async adminListWalkoverClaims(adminUserId: string, id: string) {
    await this.assertSuperAdmin(adminUserId);
    const claims = await this.prisma.eventCampaignWalkoverClaim.findMany({
      where: { campaignId: id },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 100,
      include: {
        claimant: { select: { id: true, fullName: true, player: { select: { playerCode: true, identity: { select: { inGameName: true } } } } } },
        opponent: { select: { id: true, fullName: true, player: { select: { playerCode: true, identity: { select: { inGameName: true } } } } } },
        match: {
          include: {
            fixture: {
              select: {
                roundName: true,
                scheduledAt: true,
                homeRegistration: { include: { members: { select: { userId: true } } } },
              },
            },
            chatMessages: {
              where: { deletedAt: null },
              select: { senderUserId: true, createdAt: true },
            },
            timeProposals: {
              select: { proposedByUserId: true, status: true, startsAt: true },
            },
          },
        },
      },
    });
    return {
      success: true,
      data: {
        claims: claims.map((c) => {
          const claimantChats = c.match.chatMessages.filter((m) => m.senderUserId === c.claimantUserId).length;
          const opponentChats = c.match.chatMessages.filter((m) => m.senderUserId === c.opponentUserId).length;
          const isHomeClaimant =
            c.match.fixture.homeRegistration?.members.some((m) => m.userId === c.claimantUserId) ?? false;
          return {
            id: c.id,
            matchId: c.matchId,
            kind: c.kind,
            status: c.status,
            reason: c.reason,
            screenshotUrl: c.screenshotUrl,
            roundName: c.match.fixture.roundName,
            scheduledAt: c.match.fixture.scheduledAt?.toISOString() ?? null,
            claimantName: c.claimant.player?.identity?.inGameName || c.claimant.fullName,
            claimantCode: c.claimant.player?.playerCode ?? null,
            claimantReadyAt: (isHomeClaimant ? c.match.homeReadyAt : c.match.awayReadyAt)?.toISOString() ?? null,
            claimantChats,
            opponentName: c.opponent.player?.identity?.inGameName || c.opponent.fullName,
            opponentCode: c.opponent.player?.playerCode ?? null,
            opponentReadyAt: (isHomeClaimant ? c.match.awayReadyAt : c.match.homeReadyAt)?.toISOString() ?? null,
            opponentChats,
            proposalsCount: c.match.timeProposals.length,
            createdAt: c.createdAt.toISOString(),
            decidedAt: c.decidedAt?.toISOString() ?? null,
            decisionNote: c.decisionNote,
          };
        }),
      },
      error: null,
    };
  }

  async adminDecideWalkoverClaim(
    adminUserId: string,
    campaignId: string,
    claimId: string,
    dto: DecideWalkoverClaimDto,
  ) {
    await this.assertSuperAdmin(adminUserId);
    const campaign = await this.prisma.eventCampaign.findUnique({ where: { id: campaignId } });
    if (!campaign) throw new NotFoundException('Event Cup campaign not found.');
    const claim = await this.prisma.eventCampaignWalkoverClaim.findFirst({
      where: { id: claimId, campaignId },
      include: {
        match: {
          include: {
            fixture: {
              include: {
                homeRegistration: { include: { members: true } },
                awayRegistration: { include: { members: true } },
              },
            },
          },
        },
      },
    });
    if (!claim) throw new NotFoundException('Claim not found.');
    if (claim.status !== 'PENDING') throw new ConflictException('This claim has already been decided.');
    if (
      (claim.kind === 'EXTENSION' && (dto.decision === 'AWARD_WALKOVER' || dto.decision === 'DOUBLE_FORFEIT')) ||
      (claim.kind === 'WALKOVER' && dto.decision === 'EXTEND')
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'INVALID_CLAIM_DECISION',
          message: `Decision ${dto.decision} is not valid for a ${claim.kind} claim.`,
        },
      });
    }

    // Atomically claim the PENDING row before running side effects to prevent TOCTOU races.
    const claimed = await this.prisma.eventCampaignWalkoverClaim.updateMany({
      where: { id: claim.id, campaignId, status: 'PENDING' },
      data: { status: 'PROCESSING', decidedByUserId: adminUserId },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('This claim has already been decided or is currently being processed.');
    }

    const nextStatus =
      dto.decision === 'AWARD_WALKOVER'
        ? 'AWARDED_WALKOVER'
        : dto.decision === 'DOUBLE_FORFEIT'
          ? 'DOUBLE_FORFEIT'
          : dto.decision === 'EXTEND'
            ? 'EXTENDED'
            : 'REJECTED';
    let matchCompletedByThisCall = false;

    const applyNoShowStrike = async (targetUserId: string) => {
      const targetEntry = await this.prisma.eventCampaignEntry.findUnique({
        where: { campaignId_userId: { campaignId, userId: targetUserId } },
      });
      if (!targetEntry) return;
      const nextNoShow = targetEntry.noShowCount + 1;
      await this.prisma.eventCampaignEntry.update({
        where: { id: targetEntry.id },
        data: {
          noShowCount: nextNoShow,
          ...(nextNoShow >= 2 ? { status: 'DISQUALIFIED', withdrawnAt: new Date() } : {}),
        },
      });
      if (nextNoShow >= 2 && targetEntry.registrationId) {
        await this.prisma.tournamentRegistration.update({
          where: { id: targetEntry.registrationId },
          data: { status: 'WITHDRAWN' },
        });
      }
    };

    try {
      if (dto.decision === 'AWARD_WALKOVER' || dto.decision === 'DOUBLE_FORFEIT') {
        if (claim.match.status === 'COMPLETED') {
          throw new ConflictException('This match is already completed.');
        }
        if (!this.resultsService) {
          throw new ConflictException('Result processing service is unavailable.');
        }
        const homeIds = claim.match.fixture.homeRegistration?.members.map((m) => m.userId) ?? [];
        const claimantIsHome = homeIds.includes(claim.claimantUserId);
        const homeScore =
          dto.decision === 'DOUBLE_FORFEIT' ? 0 : claimantIsHome ? campaign.walkoverScore : 0;
        const awayScore =
          dto.decision === 'DOUBLE_FORFEIT' ? 0 : claimantIsHome ? 0 : campaign.walkoverScore;

        const submitted = await this.resultsService.submitResult(adminUserId, claim.matchId, {
          homeScore,
          awayScore,
        });
        const subId = submitted.data.submission.id;
        await this.resultsService.confirmResult(adminUserId, subId);
        matchCompletedByThisCall = true;

        if (dto.decision === 'DOUBLE_FORFEIT') {
          const sideRegistrationIds = [
            claim.match.fixture.homeRegistrationId,
            claim.match.fixture.awayRegistrationId,
          ].filter((regId): regId is string => Boolean(regId));
          if (sideRegistrationIds.length > 0 && typeof this.prisma.tournamentStandingAdjustment?.createMany === 'function') {
            await this.prisma.tournamentStandingAdjustment.createMany({
              data: sideRegistrationIds.map((registrationId) => ({
                tournamentId: campaign.tournamentId,
                registrationId,
                matchId: claim.matchId,
                pointsDelta: -1,
                goalsForDelta: 0,
                goalsAgainstDelta: 0,
                reason: 'Event Cup double forfeit (-1 pt draw reversal)',
                issuedByUserId: adminUserId,
              })),
            });
          }
          await applyNoShowStrike(claim.claimantUserId);
          await applyNoShowStrike(claim.opponentUserId);
        }

        if (dto.decision === 'AWARD_WALKOVER') {
          await applyNoShowStrike(claim.opponentUserId);
        }
      } else if (dto.decision === 'EXTEND') {
        const hours = dto.extensionHours ?? 6;
        const baseTime = claim.match.fixture.scheduledAt?.getTime() ?? Date.now();
        const nextScheduledAt = new Date(Math.max(baseTime, Date.now()) + hours * 3_600_000);
        const maxExt = campaign.maxExtensionsPerPlayer;
        const applyExtension = async (tx: Prisma.TransactionClient) => {
          const bumped = await tx.eventCampaignEntry.updateMany({
            where: {
              campaignId,
              userId: claim.claimantUserId,
              extensionsUsed: { lt: maxExt },
            },
            data: { extensionsUsed: { increment: 1 } },
          });
          if (bumped.count !== 1) {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code: 'EXTENSION_LIMIT_REACHED',
                message: `This player has already used all ${maxExt} allowed extension(s).`,
              },
            });
          }
          await tx.fixture.update({
            where: { id: claim.match.fixtureId },
            data: { scheduledAt: nextScheduledAt },
          });
        };
        if (typeof this.prisma.$transaction === 'function') {
          await this.prisma.$transaction(async (tx) => applyExtension(tx));
        } else {
          await applyExtension(this.prisma as unknown as Prisma.TransactionClient);
        }
      }

      const updated = await this.prisma.eventCampaignWalkoverClaim.update({
        where: { id: claim.id },
        data: {
          status: nextStatus,
          decidedByUserId: adminUserId,
          decisionNote: dto.decisionNote?.trim() || null,
          decidedAt: new Date(),
        },
      });
      await this.prisma.auditLog.create({
        data: {
          actorUserId: adminUserId,
          action: `EVENT_CUP_${nextStatus}`,
          targetType: 'EVENT_CAMPAIGN_CLAIM',
          targetId: claim.id,
          metadata: {
            campaignId,
            matchId: claim.matchId,
            decision: dto.decision,
            claimantUserId: claim.claimantUserId,
            opponentUserId: claim.opponentUserId,
            decisionNote: dto.decisionNote ?? null,
          },
        },
      });
      return { success: true, data: { claim: updated }, error: null };
    } catch (error) {
      if (matchCompletedByThisCall) {
        // Never reset a claim back to PENDING once the underlying match is COMPLETED.
        await this.prisma.eventCampaignWalkoverClaim
          .update({
            where: { id: claim.id },
            data: {
              status: nextStatus,
              decidedByUserId: adminUserId,
              decisionNote: dto.decisionNote?.trim() || 'Completed after match result confirmation (reconciled).',
              decidedAt: new Date(),
            },
          })
          .catch(() => {});
        throw error;
      }
      await this.prisma.eventCampaignWalkoverClaim
        .updateMany({
          where: { id: claim.id, campaignId, status: 'PROCESSING' },
          data: { status: 'PENDING', decidedByUserId: null },
        })
        .catch(() => {});
      throw error;
    }
  }

  async adminReviewReferral(
    adminUserId: string,
    campaignId: string,
    referredUserId: string,
    dto: ReviewReferralDto,
  ) {
    await this.assertSuperAdmin(adminUserId);
    const flag = await this.prisma.eventCampaignReferralFlag.upsert({
      where: { campaignId_referredUserId: { campaignId, referredUserId } },
      create: {
        id: randomUUID(),
        campaignId,
        referredUserId,
        status: dto.status,
        reason: dto.reason?.trim() || null,
        reviewedByUserId: adminUserId,
        reviewedAt: new Date(),
      },
      update: {
        status: dto.status,
        reason: dto.reason?.trim() || null,
        reviewedByUserId: adminUserId,
        reviewedAt: new Date(),
      },
    });
    return { success: true, data: { flag }, error: null };
  }
}
