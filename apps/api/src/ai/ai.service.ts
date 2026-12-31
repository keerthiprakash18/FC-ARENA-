import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

import {
  PrismaService,
} from '../database/prisma.service.js';

import type {
  AiChatDto,
} from './dto/chat.dto.js';
import { fetchWithTimeout } from '../security/external-request.js';

const MINUTE_LIMIT = 10;
const DAILY_LIMIT = 30;
const AI_REQUEST_TIMEOUT_MS = 10_000;

interface ProviderChatResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
}

@Injectable()
export class AiService {
  constructor(
    private readonly prisma:
      PrismaService,
  ) {}

  getStatus() {
    const configured =
      this.isConfigured();

    return {
      success: true,

      data: {
        enabled: true,
        configured,
        providerEnabled:
          this.isEnabled() &&
          configured,
        fallbackEnabled:
          true,
        mode:
          'READ_ONLY',
        limits: {
          perMinute:
            MINUTE_LIMIT,
          perDay:
            DAILY_LIMIT,
        },
      },

      error: null,
    };
  }

  async chat(
    userId: string,
    dto: AiChatDto,
  ) {
    await this.consumeLimit(
      userId,
    );

    const context =
      await this.buildContext(
        userId,
      );

    let answer:
      string;

    let engine:
      'PROVIDER'
      | 'LOCAL_FALLBACK' =
      'LOCAL_FALLBACK';

    if (
      this.isEnabled() &&
      this.isConfigured()
    ) {
      try {
        answer =
          await this.requestProvider(
            dto,
            context,
          );

        engine =
          'PROVIDER';
      } catch {
        answer =
          this.localAnswer(
            dto.message,
            context,
          );
      }
    } else {
      answer =
        this.localAnswer(
          dto.message,
          context,
        );
    }

    return {
      success: true,

      data: {
        answer,
        generatedAt:
          new Date().toISOString(),
        mode:
          'READ_ONLY',
        engine,
      },

      error: null,
    };
  }

  private isEnabled(): boolean {
    return (
      process.env.AI_ASSISTANT_ENABLED
        ?.trim()
        .toLowerCase() ===
      'true'
    );
  }

  private isConfigured(): boolean {
    return Boolean(
      process.env.AI_PROVIDER_BASE_URL
        ?.trim() &&
        process.env.AI_PROVIDER_API_KEY
          ?.trim() &&
        process.env.AI_PROVIDER_MODEL
          ?.trim(),
    );
  }

  private async consumeLimit(
    userId: string,
  ): Promise<void> {
    const now =
      Date.now();

    const today = new Date(now);
    today.setUTCHours(0, 0, 0, 0);

    await this.prisma.$transactionWithRetry(async (tx) => {
      const bucket = await tx.aiUsageBucket.upsert({
        where: { userId_day: { userId, day: today } },
        create: { userId, day: today, minuteStartedAt: new Date(now) },
        update: {},
      });

      const minuteExpired = now - bucket.minuteStartedAt.getTime() >= 60_000;
      const minuteCount = minuteExpired ? 0 : bucket.minuteCount;
      if (minuteCount >= MINUTE_LIMIT) {
        throw new HttpException({
          success: false,
          data: null,
          error: { code: 'AI_RATE_LIMIT_MINUTE', message: 'Too many AI questions. Try again in a minute.' },
        }, HttpStatus.TOO_MANY_REQUESTS);
      }
      if (bucket.dayCount >= DAILY_LIMIT) {
        throw new HttpException({
          success: false,
          data: null,
          error: { code: 'AI_RATE_LIMIT_DAILY', message: 'Your FC ARENA AI daily limit has been reached.' },
        }, HttpStatus.TOO_MANY_REQUESTS);
      }

      await tx.aiUsageBucket.update({
        where: { userId_day: { userId, day: today } },
        data: {
          minuteStartedAt: minuteExpired ? new Date(now) : undefined,
          minuteCount: minuteCount + 1,
          dayCount: { increment: 1 },
        },
      });
    }, { isolationLevel: 'Serializable' });
  }

  private async buildContext(
    userId: string,
  ) {
    const now =
      new Date();

    const [
      user,
      memberships,
      entries,
      statistics,
      fixtures,
    ] =
      await Promise.all([
        this.prisma.user.findUnique({
          where: {
            id:
              userId,
          },

          select: {
            fullName: true,

            player: {
              select: {
                playerCode:
                  true,

                identity: {
                  select: {
                    inGameName:
                      true,
                    isVerified:
                      true,
                  },
                },
              },
            },
          },
        }),

        this.prisma.leagueMember.findMany({
          where: {
            userId,
          },

          select: {
            type: true,

            league: {
              select: {
                id: true,
                name: true,
              },
            },
          },

          orderBy: {
            joinedAt:
              'asc',
          },
        }),

        this.prisma.tournamentRegistrationMember.findMany({
          where: {
            userId,
          },

          select: {
            createdAt: true,

            registration: {
              select: {
                entryName:
                  true,
                status:
                  true,
              },
            },

            tournament: {
              select: {
                id: true,
                name: true,
                status: true,
                competitionFormat:
                  true,

                league: {
                  select: {
                    id: true,
                    name: true,
                  },
                },
              },
            },
          },

          orderBy: {
            createdAt:
              'desc',
          },

          take: 6,
        }),

        this.prisma.playerTournamentStatistic.findMany({
          where: {
            userId,
            tournament: {
              status: {
                not: 'CANCELLED',
              },
            },
          },

          select: {
            matches: true,
            wins: true,
            draws: true,
            losses: true,
            goalsFor: true,
            goalsAgainst:
              true,
            goalDifference:
              true,
            form: true,
            updatedAt: true,

            tournament: {
              select: {
                id: true,
                name: true,
                status: true,
              },
            },
          },

          orderBy: {
            updatedAt:
              'desc',
          },

          take: 6,
        }),

        this.prisma.fixture.findMany({
          where: {
            status: {
              notIn: [
                'COMPLETED',
                'CANCELLED',
              ],
            },

            AND: [
              {
                OR: [
                  {
                    scheduledAt: {
                      gte:
                        now,
                    },
                  },
                  {
                    scheduledAt:
                      null,
                  },
                ],
              },
              {
                OR: [
                  {
                    homeRegistration: {
                      is: {
                        members: {
                          some: {
                            userId,
                          },
                        },
                      },
                    },
                  },
                  {
                    awayRegistration: {
                      is: {
                        members: {
                          some: {
                            userId,
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },

          select: {
            id: true,
            fixtureCode:
              true,
            roundName:
              true,
            matchday: true,
            scheduledAt:
              true,
            status: true,

            tournament: {
              select: {
                id: true,
                name: true,
              },
            },

            homeRegistration: {
              select: {
                entryName:
                  true,
                members: {
                  select: {
                    user: {
                      select: {
                        fullName: true,
                        player: {
                          select: {
                            identity: {
                              select: {
                                inGameName: true,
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

            awayRegistration: {
              select: {
                entryName:
                  true,
                members: {
                  select: {
                    user: {
                      select: {
                        fullName: true,
                        player: {
                          select: {
                            identity: {
                              select: {
                                inGameName: true,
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

            match: {
              select: {
                id: true,
                status: true,
              },
            },
          },

          orderBy: [
            { scheduledAt: { sort: 'asc', nulls: 'last' } },
            { sequence: 'asc' },
            { id: 'asc' },
          ],
          take: 5,
        }),
      ]);

    const registrationName = (
      registration:
        | {
            entryName: string | null;
            members?: Array<{
              user: {
                fullName: string;
                player?: { identity?: { inGameName: string | null } | null } | null;
              };
            }>;
          }
        | null
        | undefined,
    ) => {
      if (!registration) return 'TBD';
      if (registration.entryName) return registration.entryName;
      const names = (registration.members ?? [])
        .map(
          (member) =>
            member.user.player?.identity?.inGameName ?? member.user.fullName,
        )
        .filter(Boolean);
      return names.join(' + ') || 'TBD';
    };

    const upcomingFixtures =
      fixtures
        .map((fixture) => ({
          id:
            fixture.id,
          fixtureCode:
            fixture.fixtureCode,
          tournamentId:
            fixture.tournament.id,
          tournament:
            fixture.tournament.name,
          roundName:
            fixture.roundName,
          matchday:
            fixture.matchday,
          scheduledAt:
            fixture.scheduledAt
              ?.toISOString() ??
            null,
          status:
            fixture.status,
          home:
            registrationName(fixture.homeRegistration),
          away:
            registrationName(fixture.awayRegistration),
          matchId:
            fixture.match?.id ??
            null,
          matchStatus:
            fixture.match?.status ??
            null,
        }));

    return {
      player: {
        name:
          user?.player
            ?.identity
            ?.inGameName ??
          user?.fullName ??
          'FC ARENA Player',
        playerCode:
          user?.player
            ?.playerCode ??
          null,
        verified:
          user?.player
            ?.identity
            ?.isVerified ??
          false,
      },

      leagues:
        memberships.map(
          (membership) => ({
            id:
              membership.league.id,
            name:
              membership.league.name,
            membershipType:
              membership.type,
          }),
        ),

      tournaments:
        entries.map(
          (entry) => ({
            id:
              entry.tournament.id,
            name:
              entry.tournament.name,
            status:
              entry.tournament.status,
            competitionFormat:
              entry.tournament
                .competitionFormat,
            league:
              entry.tournament.league
                .name,
            entryName:
              entry.registration
                .entryName,
            registrationStatus:
              entry.registration
                .status,
          }),
        ),

      recentStatistics:
        statistics.map(
          (stat) => ({
            tournament:
              stat.tournament.name,
            tournamentStatus:
              stat.tournament.status,
            matches:
              stat.matches,
            wins:
              stat.wins,
            draws:
              stat.draws,
            losses:
              stat.losses,
            goalsFor:
              stat.goalsFor,
            goalsAgainst:
              stat.goalsAgainst,
            goalDifference:
              stat.goalDifference,
            form:
              stat.form,
          }),
        ),

      upcomingFixtures,
      fcMobileItems: await (async () => {
        if (!this.prisma.fcMobileItem?.findMany) return [];
        try {
          const rows = await this.prisma.fcMobileItem.findMany({
            where: { status: 'PUBLISHED' },
            orderBy: [{ confidence: 'asc' }, { createdAt: 'desc' }],
            take: 8,
            select: {
              title: true,
              type: true,
              confidence: true,
              redeemCode: true,
              sourceLabel: true,
              sourceUrl: true,
            },
          });
          return rows;
        } catch {
          return [];
        }
      })(),
    };
  }

  private localAnswer(
    rawMessage: string,
    context: {
      player: {
        name: string;
        playerCode: string | null;
        verified: boolean;
      };
      leagues: Array<{
        id: string;
        name: string;
        membershipType: string;
      }>;
      tournaments: Array<{
        id: string;
        name: string;
        status: string;
        competitionFormat: string;
        league: string;
        entryName: string | null;
        registrationStatus: string;
      }>;
      recentStatistics: Array<{
        tournament: string;
        tournamentStatus: string;
        matches: number;
        wins: number;
        draws: number;
        losses: number;
        goalsFor: number;
        goalsAgainst: number;
        goalDifference: number;
        form: string;
      }>;
      upcomingFixtures: Array<{
        id: string;
        fixtureCode: string;
        tournamentId: string;
        tournament: string;
        roundName: string;
        matchday: number | null;
        scheduledAt: string | null;
        status: string;
        home: string;
        away: string;
        matchId: string | null;
        matchStatus: string | null;
      }>;
      fcMobileItems?: Array<{
        title: string;
        type: string;
        confidence: string;
        redeemCode: string | null;
        sourceLabel: string;
        sourceUrl: string;
      }>;
    },
  ): string {
    const message =
      rawMessage
        .trim()
        .toLowerCase();

    const includesAny = (
      words: string[],
    ) =>
      words.some(
        (word) =>
          message.includes(
            word,
          ),
      );

    if (
      includesAny([
        'redeem',
        'promo code',
        'fc mobile',
        'leak',
        'rumor',
        'rumour',
        'upcoming event',
        'next event',
        'events',
      ])
    ) {
      const items = context.fcMobileItems ?? [];
      if (items.length === 0) {
        return 'Open More → FC Mobile Hub (/events) to check live events, leaks, and active redeem codes. Official codes are always redeemed at https://redeem.fcm.ea.com/.';
      }
      const wantsCodes = includesAny(['redeem', 'code']);
      const filtered = wantsCodes ? items.filter((item) => Boolean(item.redeemCode) || item.type === 'REDEEM_CODE') : items;
      const list = (filtered.length > 0 ? filtered : items)
        .slice(0, 4)
        .map((item) =>
          item.redeemCode
            ? `• ${item.redeemCode} — ${item.title} [${item.confidence}] (${item.sourceLabel}: ${item.sourceUrl})`
            : `• ${item.title} [${item.type} · ${item.confidence}] (${item.sourceLabel}: ${item.sourceUrl})`,
        )
        .join('\n');
      return `${wantsCodes ? 'Active FC Mobile redeem codes' : 'Latest FC Mobile events & leaks'} (redeem only at https://redeem.fcm.ea.com/):\n${list}\nOpen More → FC Mobile Hub for voting & reminders.`;
    }

    if (
      includesAny([
        'next match',
        'upcoming match',
        'next fixture',
        'fixture',
      ])
    ) {
      const fixture =
        context.upcomingFixtures[0];

      if (!fixture) {
        return 'I cannot find an upcoming fixture for you right now. Open Fixtures to check newly generated or unscheduled matches.';
      }

      const schedule =
        fixture.scheduledAt
          ? new Date(
              fixture.scheduledAt,
            ).toLocaleString(
              'en-IN',
              {
                dateStyle:
                  'medium',
                timeStyle:
                  'short',
                timeZone: 'Asia/Kolkata',
              },
            )
          : 'Schedule pending';

      return `Your next recorded fixture is ${fixture.home} vs ${fixture.away} in ${fixture.tournament} · ${fixture.roundName}. ${schedule} (IST). Open Fixtures for Match Center details.`;
    }

    if (
      includesAny([
        'league',
      ])
    ) {
      if (
        context.leagues.length ===
        0
      ) {
        return 'You are not currently linked to a League. Open League to join with a League Code or create a new League.';
      }

      const leagues =
        context.leagues
          .map(
            (league) =>
              `${league.name} (${league.membershipType})`,
          )
          .join(', ');

      return `Your current FC ARENA Leagues: ${leagues}. A player can belong to a maximum of 4 Leagues (1 Primary and up to 3 Secondary).`;
    }

    if (
      includesAny([
        'tournament',
      ])
    ) {
      if (
        includesAny([
          'create',
          'setup',
          'how',
        ])
      ) {
        return 'League admins can create a Tournament and complete it through Setup → Teams → Groups when required → Fixture Settings → Fixture Preview → Qualification when required → Review → Publish.';
      }

      if (
        context.tournaments.length ===
        0
      ) {
        return 'I cannot find a Tournament registration for you right now. Open Tournament to view competitions in your selected League.';
      }

      const recent =
        context.tournaments
          .slice(
            0,
            3,
          )
          .map(
            (tournament) =>
              `${tournament.name} (${tournament.status})`,
          )
          .join(', ');

      return `Your recent Tournament context: ${recent}.`;
    }

    if (
      includesAny([
        'stat',
        'record',
        'win',
        'loss',
        'goal',
        'form',
      ])
    ) {
      if (
        context.recentStatistics.length ===
        0
      ) {
        return 'No verified Tournament statistics are available for your account yet. Stats are updated from confirmed Match Results.';
      }

      const totals =
        context.recentStatistics.reduce(
          (
            sum,
            stat,
          ) => ({
            matches:
              sum.matches +
              stat.matches,
            wins:
              sum.wins +
              stat.wins,
            draws:
              sum.draws +
              stat.draws,
            losses:
              sum.losses +
              stat.losses,
            goalsFor:
              sum.goalsFor +
              stat.goalsFor,
            goalsAgainst:
              sum.goalsAgainst +
              stat.goalsAgainst,
          }),
          {
            matches: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            goalsFor: 0,
            goalsAgainst: 0,
          },
        );

      return `Across your recent recorded Tournament stats: ${totals.matches} matches, ${totals.wins} wins, ${totals.draws} draws, ${totals.losses} losses, ${totals.goalsFor} goals for and ${totals.goalsAgainst} goals against. Open More → Career Stats for the full record.`;
    }

    if (
      includesAny([
        'result',
        'score',
        'ocr',
        'screenshot',
      ])
    ) {
      return 'Open the relevant Match from Fixtures. A permitted participant or admin can submit the score manually or upload a result screenshot for OCR. Standings and player statistics update only after the normal admin verification flow.';
    }

    if (
      includesAny([
        'group',
      ])
    ) {
      return 'Tournament groups are admin-controlled. Admins can create, rename and delete groups, move teams between groups, or use supported even/random distribution before generating group fixtures.';
    }

    if (
      includesAny([
        'poster',
      ])
    ) {
      return 'Open a Tournament and choose Auto Poster. FC ARENA can generate share graphics from real Fixture, Result, Standings and Champion data.';
    }

    if (
      includesAny([
        'role',
        'admin',
        'permission',
        'audit',
      ])
    ) {
      return 'League admins can open League Settings → Roles & Audit to assign supported scoped roles and review recorded permission changes. Tournament Admin and Match Admin permissions are enforced by the backend.';
    }

    return `Hi ${context.player.name}. FC ARENA Assist is ready in read-only mode. I can explain app workflows and use your current League, Tournament, Fixture and verified statistics context. Try “What is my next match?”, “Show my stats”, “How do I submit a result?”, or “How do Auto Posters work?”`;
  }

  private async requestProvider(
    dto: AiChatDto,
    context: unknown,
  ): Promise<string> {
    const baseUrl =
      process.env.AI_PROVIDER_BASE_URL!
        .trim()
        .replace(
          /\/$/,
          '',
        );

    const apiKey =
      process.env.AI_PROVIDER_API_KEY!
        .trim();

    const model =
      process.env.AI_PROVIDER_MODEL!
        .trim();

    const systemPrompt =
      [
        'You are FC ARENA AI Assistant.',
        'You are strictly READ ONLY. Never claim to create, update, delete, approve, verify, schedule, submit, publish or otherwise change FC ARENA data.',
        'You may explain how the user can perform supported actions in the app.',
        'Use only the supplied FC ARENA context for personal match, league, tournament and statistics facts. If data is absent, say it is not currently available instead of guessing.',
        'Reply in concise, clear English.',
        'Core FC ARENA rules: a player can belong to at most 4 leagues (1 Primary and up to 3 Secondary); tournament setup uses separate setup/teams/groups/fixture settings/preview/review steps; fixtures are previewed before save; confirmed results drive standings/statistics; OCR result submissions require the normal verification flow.',
        'Do not expose internal IDs unless they are directly useful for navigation or support.',
        'Current authenticated user context follows as JSON:',
        JSON.stringify(
          context,
        ),
      ].join(
        '\n',
      );

    try {
      const response =
        await fetchWithTimeout(
          `${baseUrl}/chat/completions`,
          {
            method:
              'POST',

            headers: {
              'Content-Type':
                'application/json',
              Authorization:
                `Bearer ${apiKey}`,
            },

            body:
              JSON.stringify({
                model,
                messages: [
                  {
                    role:
                      'system',
                    content:
                      systemPrompt,
                  },
                  ...(dto.history ??
                    []).map(
                    (item) => ({
                      role:
                        item.role,
                      content:
                        item.content
                          .trim()
                          .slice(
                            0,
                            1000,
                          ),
                    }),
                  ),
                  {
                    role:
                      'user',
                    content:
                      dto.message
                        .trim(),
                  },
                ],
                max_tokens:
                  450,
              }),

          },
          AI_REQUEST_TIMEOUT_MS,
        );

      if (!response.ok) {
        throw new Error(
          'AI provider rejected the request.',
        );
      }

      const payload =
        (await response.json()) as
          ProviderChatResponse;

      const answer =
        payload.choices?.[0]
          ?.message?.content
          ?.trim();

      if (!answer) {
        throw new Error(
          'AI provider returned an empty response.',
        );
      }

      return answer;
    } catch {
      throw new ServiceUnavailableException({
        success: false,
        data: null,
        error: {
          code:
            'AI_PROVIDER_UNAVAILABLE',
          message:
            'FC ARENA AI is temporarily unavailable. Please try again later.',
        },
      });
    }
  }
}
