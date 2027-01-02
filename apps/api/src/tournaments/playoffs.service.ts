import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  randomInt,
  randomUUID,
} from 'node:crypto';

import {
  PrismaService,
} from '../database/prisma.service.js';
import { prepareFantasyFixtureRemoval } from '../fantasy/fantasy-dependencies.js';

import {
  AuthorizationService,
} from '../security/authorization.service.js';

import type {
  GeneratePlayoffsDto,
} from './dto/generate-playoffs.dto.js';
import type { EnableLeaguePlayoffsDto } from './dto/enable-league-playoffs.dto.js';

import {
  buildPlayoffSeedPlan,
} from './playoff-seeding.js';
import {
  groupAdjustmentsByMatch,
  resolveOfficialMatchScore,
  summarizeStandingAdjustments,
} from '../results/standing-adjustments.js';

import {
  buildUniversalPlayoffPlan,
  type PlayoffSourceRef,
  type UniversalPlayoffBlueprint,
} from './universal-playoff-engine.js';
import { resolveEliteCupPlayoffQualifierCount } from './elite-cup-engine.js';
import { buildUclPlayoffPlan, uclQualification } from './ucl-engine.js';
import { rankUclEntries } from './ucl-ranking.js';
import { deduplicateFixtureRecords, isCanonicalCompletedFixture } from './fixture-deduplication.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  bestThirdPlayoffSettings,
  coversSingleRoundRobin,
  loadGroupFairPlay,
  rankBestThirdGroups,
  usesBestThirdPlayoffs,
} from './best-third-playoffs.js';


interface RankedEntry {
  id: string;
  entryName: string;
  groupId: string | null;
  groupPosition: number | null;
  sortOrder: number;
  createdAt: Date;
  points: number;
  goalDifference: number;
  goalsFor: number;
  wins: number;
  uclRank?: number;
}

interface RankedGroup {
  id: string;
  name: string;
  position: number;
  qualifiers: RankedEntry[];
}

interface ReseedFixtureRecord {
  id: string;
  fixtureCode: string;
  phase: string;
  sequence: number;
  status: string;
  scheduledAt: Date | null;
  resultDeadlineAt?: Date | null;
  matchday?: number | null;
  homeRegistrationId: string | null;
  awayRegistrationId: string | null;
  roundNumber: number;
  roundName: string;
  bracketPosition: number;
  nextFixtureId: string | null;
  nextSlot: 'HOME' | 'AWAY' | null;
  loserNextFixtureId: string | null;
  loserNextSlot: 'HOME' | 'AWAY' | null;
  match: {
    status: string;
    confirmedResultSubmissionId: string | null;
    homeReadyAt: Date | null;
    awayReadyAt: Date | null;
    _count: {
      resultSubmissions: number;
      statEvents: number;
      ocrExtractions: number;
      disputes: number;
    };
  } | null;
}


@Injectable()
export class PlayoffsService {
  constructor(
    private readonly prisma:
      PrismaService,

    private readonly authorization:
      AuthorizationService,
  ) {}

  /**
   * Convert a running one-table league into League + Knockout without
   * touching a single fixture, match, result or registration.
   *
   * Its round-robin stage stays intact; the overall table seeds the selected
   * top N only after every existing STAGE match has finished.
   */
  async enableLeaguePlayoffs(
    userId: string,
    tournamentId: string,
    dto: EnableLeaguePlayoffsDto,
  ) {
    return this.changeLeaguePlayoffs(userId, tournamentId, dto, false);
  }

  /**
   * Organizers may change a previously saved one-table playoff configuration.
   * Never redraw or delete a published bracket, or mutate league fixtures.
   */
  async reconfigureLeaguePlayoffs(
    userId: string,
    tournamentId: string,
    dto: EnableLeaguePlayoffsDto,
  ) {
    return this.changeLeaguePlayoffs(userId, tournamentId, dto, true);
  }

  private async changeLeaguePlayoffs(
    userId: string,
    tournamentId: string,
    dto: EnableLeaguePlayoffsDto,
    reconfigure: boolean,
  ) {
    return this.prisma.$transactionWithRetry(async tx => {
      const tournament = await tx.tournament.findUnique({
        where: { id: tournamentId },
      });
      if (!tournament) throw this.tournamentNotFound();

      const authorization = new AuthorizationService(tx as PrismaService);
      await authorization.assertCanManageTournamentPermission(userId, tournamentId, 'MANAGE_SETTINGS');
      await authorization.assertCanManageTournamentPermission(userId, tournamentId, 'MANAGE_FIXTURES');

      const fail = (code: string, message: string): never => {
        throw new ConflictException({ success: false, data: null, error: { code, message } });
      };
      if (dto.confirmation.trim() !== tournament.name) {
        fail('TOURNAMENT_CONFIRMATION_MISMATCH', 'Type the exact tournament name to confirm the new winner format.');
      }
      if (!['DRAFT', 'REGISTRATION_CLOSED', 'ACTIVE'].includes(tournament.status)) {
        fail('LEAGUE_PLAYOFFS_LOCKED', 'Completed or cancelled tournaments cannot change their winner format.');
      }
      if (reconfigure) {
        if (tournament.competitionFormat !== 'GROUP_STAGE_KNOCKOUT' ||
            tournament.groupMode !== 'SINGLE_GROUP' ||
            tournament.playoffSource !== 'OVERALL_STANDINGS' ||
            tournament.playoffSeedingBasis !== 'OVERALL_PERFORMANCE') {
          fail('LEAGUE_PLAYOFFS_FORMAT', 'Only a saved, one-table League + Playoffs configuration can be edited here.');
        }
      } else if (!['LEAGUE_ROUND_ROBIN', 'DOUBLE_ROUND_ROBIN'].includes(tournament.competitionFormat)) {
        fail('LEAGUE_PLAYOFFS_FORMAT', 'Only an existing single-table league can opt into League + Knockout.');
      }

      const [groups, stageFixtures, existingPlayoffs, approved] = await Promise.all([
        tx.tournamentGroup.count({ where: { tournamentId } }),
        tx.fixture.count({ where: { tournamentId, phase: 'STAGE' } }),
        tx.fixture.count({ where: { tournamentId, phase: 'PLAYOFF' } }),
        tx.tournamentRegistration.count({ where: { tournamentId, status: 'APPROVED' } }),
      ]);

      if (groups !== 0) {
        fail('LEAGUE_PLAYOFFS_GROUPS', 'This is not a zero-group league. Preserve the existing group structure and use the group qualification setup.');
      }
      if (stageFixtures < 1) {
        fail('LEAGUE_PLAYOFFS_NO_STAGE', 'Publish the full league fixture schedule before enabling knockout qualification.');
      }
      if (existingPlayoffs !== 0) {
        fail('LEAGUE_PLAYOFFS_EXISTS', 'A playoff bracket already exists. To protect official fixture links, this format cannot be changed after the bracket is created.');
      }
      if (approved < dto.playoffQualifiersTotal) {
        fail('LEAGUE_PLAYOFFS_QUALIFIERS', `Only ${approved} teams are approved. Choose no more than ${approved} playoff qualifiers.`);
      }

      // An existing 190-game league stays the 190-game league. Change only
      // competition rules, not status, legacy ROUND_ROBIN format, leg type or
      // published fixtures. GROUP_STAGE_KNOCKOUT supports one overall table
      // when source=OVERALL_STANDINGS; actual groups remain zero.
      const after = {
        competitionFormat: 'GROUP_STAGE_KNOCKOUT' as const,
        groupMode: 'SINGLE_GROUP' as const,
        playoffSource: 'OVERALL_STANDINGS' as const,
        playoffSeedingBasis: 'OVERALL_PERFORMANCE' as const,
        playoffQualifiersTotal: dto.playoffQualifiersTotal,
        playoffFormat: dto.playoffFormat,
        qualifiersPerGroup: null,
        avoidSameGroupEarly: false,
      };
      await tx.tournament.update({
        where: { id: tournamentId },
        data: after,
      });
      await tx.auditLog.create({
        data: {
          actorUserId: userId,
          action: 'PLAYOFF_FORMAT_UPDATED',
          targetType: 'Tournament',
          targetId: tournamentId,
          scopeType: 'TOURNAMENT',
          scopeId: tournamentId,
          beforeData: {
            competitionFormat: tournament.competitionFormat,
            groupMode: tournament.groupMode,
            playoffSource: tournament.playoffSource,
            playoffQualifiersTotal: tournament.playoffQualifiersTotal,
            playoffFormat: tournament.playoffFormat,
          },
          afterData: { ...after, approved, stageFixtures, existingPlayoffs, reconfigure },
        },
      });
      return {
        success: true,
        data: {
          message: `${reconfigure ? 'League + Playoffs settings updated' : 'League + Knockout enabled'}. Top ${dto.playoffQualifiersTotal} qualify from the final league table. The champion is decided by the knockout final, not by first place in the league.`,
          playoffQualifiersTotal: dto.playoffQualifiersTotal,
          playoffFormat: dto.playoffFormat,
          stageFixturesPreserved: stageFixtures,
          existingResultsPreserved: true,
          bracketCreated: false,
        },
        error: null,
      };
    }, { isolationLevel: 'Serializable', timeout: 15_000 });
  }

  async applyBestThirdFormat(userId: string, tournamentId: string) {
    return this.saveBestThirdPlayoffs(userId, tournamentId, true);
  }

  private async saveBestThirdPlayoffs(userId: string, tournamentId: string, applyFormat: boolean) {
    return this.prisma.$transactionWithRetry(async tx => {
      const tournament = await tx.tournament.findUnique({ where: { id: tournamentId } });
      if (!tournament) throw this.tournamentNotFound();

      const authorization = new AuthorizationService(tx as PrismaService);
      if (applyFormat) {
        await authorization.assertCanManageTournamentPermission(userId, tournamentId, 'MANAGE_SETTINGS');
      }
      await authorization.assertCanManageTournamentPermission(userId, tournamentId, 'MANAGE_FIXTURES');

      const configured = usesBestThirdPlayoffs(tournament);
      const reject = (code: string, message: string): never => {
        throw new ConflictException({ success: false, data: null, error: { code, message } });
      };
      if (!['DRAFT', 'REGISTRATION_CLOSED', 'ACTIVE'].includes(tournament.status) || (!applyFormat && !configured)) {
        reject('PLAYOFF_SETUP_LOCKED', 'This tournament is no longer eligible for a Round of 16 draw. Reload the playoff setup.');
      }
      if (tournament.competitionFormat !== 'GROUP_STAGE_KNOCKOUT' ||
          tournament.groupMode !== 'MULTIPLE_GROUPS' || tournament.legType !== 'SINGLE_LEG') {
        reject('ROUND_OF_16_FORMAT_INVALID', 'Round of 16 with best third-place teams requires a single-leg group stage.');
      }

      const [groups, entries, stageFixtures, playoffs] = await Promise.all([
        tx.tournamentGroup.findMany({ where: { tournamentId }, select: { id: true } }),
        tx.tournamentRegistration.findMany({
          where: { tournamentId, status: 'APPROVED' },
          select: { id: true, groupId: true, members: { select: { userId: true } } },
        }),
        tx.fixture.findMany({
          where: { tournamentId, phase: 'STAGE' },
          include: { match: { include: { confirmedResult: true } } },
        }),
        tx.fixture.findMany({
          where: { tournamentId, phase: 'PLAYOFF' },
          include: { deadlineCase: true, match: { include: {
            arenaPost: { select: { id: true } },
            _count: { select: { resultSubmissions: true, statEvents: true, disputes: true, ocrExtractions: true } },
          } } },
        }),
      ]);
      if (groups.length !== 7 || entries.length !== 42 ||
          groups.some(group => entries.filter(entry => entry.groupId === group.id).length !== 6)) {
        reject('ROUND_OF_16_GROUPS_INVALID', 'Assign 42 approved entries to seven groups of six before using this format.');
      }

      const summary = {
        totalQualifiers: bestThirdPlayoffSettings.playoffQualifiersTotal,
        byes: 0, bracketSize: 16, secondChanceMatches: 0, playInMatches: 0,
      };
      if (playoffs.length && configured && applyFormat) {
        return { success: true, data: { ...summary, fixtures: playoffs.length, message: 'Round of 16 is already configured.' }, error: null };
      }
      if (playoffs.length && !applyFormat) {
        reject('PLAYOFFS_ALREADY_GENERATED', 'Playoff fixtures have already been generated.');
      }
      if (playoffs.some(fixture => fixture.status !== 'UNSCHEDULED' || fixture.scheduledAt ||
          fixture.resultDeadlineAt || fixture.deadlineCase || (fixture.match &&
            (fixture.match.status !== 'UNSCHEDULED' || fixture.match.confirmedResultSubmissionId ||
              fixture.match.homeReadyAt || fixture.match.awayReadyAt || fixture.match.arenaPost ||
              Object.values(fixture.match._count).some(count => count > 0))))) {
        reject('ROUND_OF_16_PLAYOFFS_STARTED', 'The current bracket has scheduled fixtures or match activity and cannot be redrawn.');
      }

      if (stageFixtures.length && !coversSingleRoundRobin(entries, stageFixtures)) {
        reject('ROUND_OF_16_STAGE_INVALID', 'This format requires one stage fixture for each same-group pairing (105 fixtures).');
      }
      const stageComplete = stageFixtures.length > 0 && stageFixtures.every(isCanonicalCompletedFixture);
      if (!stageComplete && (!applyFormat || playoffs.length)) {
        reject('STAGE_NOT_COMPLETED', 'Confirm all 105 group-stage results before drawing the Round of 16.');
      }

      let fixtures = 0;
      let qualifiers: string[] = [];
      let bestThird: string[] = [];
      if (stageComplete) {
        const adjustmentRows = tx.tournamentStandingAdjustment?.findMany
          ? await tx.tournamentStandingAdjustment.findMany({
              where: { tournamentId, revokedAt: null },
              select: { registrationId: true, matchId: true, pointsDelta: true, goalsForDelta: true, goalsAgainstDelta: true },
            })
          : [];
        const adjustmentsByMatch = groupAdjustmentsByMatch(adjustmentRows);
        const appliedMatchIds = new Set<string>();
        const results = stageFixtures.map(fixture => {
          const matchId = fixture.match?.id;
          if (matchId) appliedMatchIds.add(matchId);
          const official = resolveOfficialMatchScore(
            fixture.match!.confirmedResult!.homeScore,
            fixture.match!.confirmedResult!.awayScore,
            fixture.homeRegistrationId,
            fixture.awayRegistrationId,
            matchId ? adjustmentsByMatch.get(matchId) : undefined,
          );
          return {
            homeId: fixture.homeRegistrationId!, awayId: fixture.awayRegistrationId!,
            homeScore: official.homeScore, awayScore: official.awayScore,
          };
        });
        const fairPlay = await loadGroupFairPlay(tx, tournament, entries);
        const adjustments = summarizeStandingAdjustments(adjustmentRows, appliedMatchIds);
        const ranked = rankBestThirdGroups(tournamentId, entries, results, fairPlay, adjustments);
        bestThird = ranked.thirdPlace.slice(0, 2).map(entry => entry.id);
        qualifiers = [...ranked.groups.values()].flatMap(group => group.slice(0, 2).map(entry => entry.id)).concat(bestThird);
        const plan = buildUniversalPlayoffPlan('GLOBAL_SEEDED', this.shuffle(qualifiers));
        if (playoffs.length) {
          await prepareFantasyFixtureRemoval(tx, tournamentId, userId, playoffs.map(fixture => fixture.id), 'PLAYOFF_REBUILD');
          await tx.fixture.deleteMany({ where: { tournamentId, phase: 'PLAYOFF' } });
        }
        const publishedAt = playoffs.find(fixture => fixture.publishedAt)?.publishedAt ?? undefined;
        await this.createPlayoffFixtures(tx, tournamentId, plan.fixtures, publishedAt);
        fixtures = plan.fixtures.length;
      }
      if (applyFormat && !configured) {
        await tx.tournament.update({ where: { id: tournamentId }, data: bestThirdPlayoffSettings });
      }
      await tx.auditLog.create({
        data: {
          actorUserId: userId, action: fixtures ? 'PLAYOFFS_GENERATED' : 'PLAYOFF_FORMAT_UPDATED',
          targetType: 'Tournament', targetId: tournamentId, scopeType: 'TOURNAMENT', scopeId: tournamentId,
          afterData: { ...bestThirdPlayoffSettings, qualifiers, bestThird, fixtures, replacedFixtures: playoffs.map(fixture => fixture.id) },
        },
      });

      return {
        success: true,
        data: { ...summary, fixtures, message: fixtures
          ? 'Round of 16 drawn with the top two from each group and the two best third-place teams.'
          : 'Round of 16 saved. The draw opens after all group-stage results are confirmed.' },
        error: null,
      };
    }, { isolationLevel: 'Serializable', timeout: 15_000 });
  }


  async generatePlayoffs(
    userId: string,
    tournamentId: string,
    dto: GeneratePlayoffsDto,
    reseed = false,
  ) {
    const tournament =
      await this.prisma.tournament.findUnique({
        where: {
          id:
            tournamentId,
        },
      });


    if (!tournament) {
      throw this.tournamentNotFound();
    }


    await this.authorization.assertCanManageTournament(
      userId,
      tournamentId,
    );

    if (usesBestThirdPlayoffs(tournament) && !reseed) {
      return this.saveBestThirdPlayoffs(userId, tournamentId, false);
    }


    if (
      ![
        'GROUP_STAGE_KNOCKOUT',
        'SINGLE_ELIMINATION',
        'ELITE_CUP',
        'UCL_CUP',
      ].includes(
        tournament.competitionFormat,
      )
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'PLAYOFFS_NOT_CONFIGURED',
          message:
            'This Tournament format does not include a playoff stage.',
        },
      });
    }


    if (
      reseed &&
      tournament.playoffSeedingBasis ===
        'RANDOM'
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'RANDOM_RESEED_NOT_SUPPORTED',
          message:
            'Random seeding cannot be reapplied safely because it would create a new draw. Reset the playoff preview and generate a new random draw instead.',
        },
      });
    }


    if (
      tournament.competitionFormat === 'GROUP_STAGE_KNOCKOUT' ||
      tournament.competitionFormat === 'ELITE_CUP' ||
      tournament.competitionFormat === 'UCL_CUP'
    ) {
      await this.assertStageComplete(
        tournamentId,
      );
    }


    const [
      groups,
      approvedEntries,
      existingPlayoffs,
    ] =
      await Promise.all([
        this.prisma.tournamentGroup.findMany({
          where: {
            tournamentId,
          },
          orderBy: {
            position:
              'asc',
          },
          select: {
            id: true,
            name: true,
            position: true,
          },
        }),

        this.loadApprovedEntries(
          this.prisma,
          tournamentId,
          tournament.competitionFormat,
        ),

        this.prisma.fixture.count({
          where: {
            tournamentId,
            phase:
              'PLAYOFF',
          },
        }),
      ]);


    if (
      existingPlayoffs >
        0 &&
      !reseed
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'PLAYOFFS_ALREADY_GENERATED',
          message:
            'Playoff fixtures have already been generated.',
        },
      });
    }


    if (
      approvedEntries.length <
      2
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'NOT_ENOUGH_PLAYOFF_ENTRIES',
          message:
            'At least two approved Tournament entries are required.',
        },
      });
    }


    const source = tournament.competitionFormat === 'UCL_CUP' ? 'OVERALL_STANDINGS' :
      this.resolvePlayoffSource(
        tournament.playoffSource,
        tournament.competitionFormat,
        tournament.groupMode,
        groups.length,
      );


    const qualificationTournament = tournament.competitionFormat === 'UCL_CUP' ? {
      ...tournament,
      playoffQualifiersTotal: uclQualification(approvedEntries.length).qualifiers,
      playoffSeedingBasis: 'OVERALL_PERFORMANCE' as const,
    } :
      tournament.competitionFormat === 'ELITE_CUP' &&
      tournament.playoffQualifiersTotal === null
        ? {
            ...tournament,
            playoffQualifiersTotal: resolveEliteCupPlayoffQualifierCount(
              approvedEntries.length,
            ),
          }
        : tournament;

    const qualification =
      this.buildQualification(
        {
          source,
          tournament: qualificationTournament,
          groups,
          entries:
            approvedEntries,
          dto,
        },
      );


    const seedOrder =
      this.resolveSeedOrder(
        {
          entries:
            qualification.entries,
          groups:
            qualification.groups,
          seedingBasis:
            qualificationTournament.playoffSeedingBasis,
          format:
            tournament.playoffFormat,
          source,
        },
      );


    let protectedSlots:
      Array<
        string |
        null
      > |
      undefined;


    if (
      tournament.playoffFormat ===
        'PROTECTED_SEED' &&
      qualification.groups.length >
        1 &&
      (
        tournament.playoffSeedingBasis ===
          'AUTO' ||
        tournament.playoffSeedingBasis ===
          'GROUP_POSITION'
      )
    ) {
      const protectedPlan =
        buildPlayoffSeedPlan(
          qualification.groups.map(
            (
              group,
            ) => ({
              id:
                group.id,
              position:
                group.position,
              qualifiers:
                group.qualifiers.map(
                  (
                    entry,
                  ) => ({
                    id:
                      entry.id,
                  }),
                ),
            }),
          ),
        );

      protectedSlots =
        protectedPlan.bracketSlots;
    }


    const rawPlan = tournament.competitionFormat === 'UCL_CUP' ? buildUclPlayoffPlan(seedOrder, approvedEntries.length) :
      buildUniversalPlayoffPlan(
        tournament.playoffFormat,
        seedOrder,
        protectedSlots,
      );


    const blueprints =
      rawPlan.fixtures.map(
        (
          blueprint,
        ) => ({
          ...blueprint,
          roundName:
            tournament.competitionFormat !== 'UCL_CUP' && rawPlan.byeCount >
              0 &&
            blueprint.roundNumber ===
              1 &&
            ![
              'DOUBLE_CHANCE',
            ].includes(
              tournament.playoffFormat,
            )
              ? 'PLAY-IN'
              : blueprint.roundName,
        }),
      );


    const fingerprint =
      this.entryFingerprint(
        approvedEntries,
      );


    const operation =
      await this.prisma.$transactionWithRetry(
        async (
          tx,
        ) => {
          const currentTournament = await tx.tournament.findUnique({ where: { id: tournamentId } });
          if (
            !currentTournament ||
            usesBestThirdPlayoffs(currentTournament) ||
            currentTournament.competitionFormat !== tournament.competitionFormat ||
            currentTournament.legType !== tournament.legType ||
            currentTournament.playoffFormat !== tournament.playoffFormat ||
            currentTournament.playoffSource !== tournament.playoffSource ||
            currentTournament.playoffSeedingBasis !== tournament.playoffSeedingBasis ||
            currentTournament.playoffQualifiersTotal !== tournament.playoffQualifiersTotal ||
            currentTournament.status !== tournament.status
          ) {
            throw new ConflictException({ success: false, data: null, error: {
              code: 'PLAYOFF_FORMAT_CHANGED', message: 'Playoff settings changed. Reload before generating the bracket.',
            } });
          }
          const currentEntries =
            await this.loadApprovedEntries(
              tx,
              tournamentId,
              tournament.competitionFormat,
            );


          if (
            this.entryFingerprint(
              currentEntries,
            ) !==
            fingerprint
          ) {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code:
                  'QUALIFICATION_CHANGED',
                message:
                  'Entries, groups or standings changed while playoffs were being prepared. Recheck the playoff preview.',
              },
            });
          }


          if (
            tournament.competitionFormat ===
            'GROUP_STAGE_KNOCKOUT' ||
            tournament.competitionFormat ===
            'ELITE_CUP' ||
            tournament.competitionFormat ===
            'UCL_CUP'
          ) {
            const incomplete =
              await tx.fixture.count({
                where: {
                  tournamentId,
                  phase:
                    'STAGE',
                  status: {
                    notIn: [
                      'COMPLETED',
                      'CANCELLED',
                    ],
                  },
                },
              });


            if (
              incomplete >
              0
            ) {
              throw new ConflictException({
                success: false,
                data: null,
                error: {
                  code:
                    'STAGE_CHANGED',
                  message:
                    'Stage fixtures changed before playoff generation. Complete the stage first.',
                },
              });
            }
          }


          if (
            reseed
          ) {
            return this.reseedExisting(
              tx,
              {
                userId,
                tournamentId,
                blueprints,
                seedOrder,
              },
            );
          }


          const existing =
            await tx.fixture.count({
              where: {
                tournamentId,
                phase:
                  'PLAYOFF',
              },
            });


          if (
            existing >
            0
          ) {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code:
                  'PLAYOFFS_ALREADY_GENERATED',
                message:
                  'Playoff fixtures have already been generated.',
              },
            });
          }


          await this.createPlayoffFixtures(tx, tournamentId, blueprints);

          await tx.auditLog.create({
            data: {
              actorUserId:
                userId,
              action:
                'PLAYOFFS_GENERATED',
              targetType:
                'Tournament',
              targetId:
                tournamentId,
              scopeType:
                'TOURNAMENT',
              scopeId:
                tournamentId,
              afterData: {
                playoffFormat:
                  tournament.playoffFormat,
                playoffSource:
                  source,
                qualifiers:
                  seedOrder,
                fixtures:
                  blueprints.length,
              },
            },
          });


          return {
            fixtures:
              blueprints.length,
            reseedChanged:
              false,
          };
        },
        {
          isolationLevel:
            'Serializable',
        },
      );


    return {
      success:
        true,

      data: {
        message:
          reseed
            ? operation.reseedChanged
              ? 'Existing playoffs updated to the saved playoff format. Safe stale pre-match state was reset where needed.'
              : 'Existing playoffs already match the saved playoff format. No changes were needed.'
            : 'Playoff stage generated successfully.',

        playoffFormat:
          tournament.playoffFormat,

        playoffSource:
          source,

        qualifiersPerGroup:
          qualification.qualifiersPerGroup,

        totalQualifiers:
          seedOrder.length,

        byes:
          rawPlan.byeCount,

        playInMatches:
          rawPlan.playInMatches,

        secondChanceMatches:
          rawPlan.secondChanceMatches,

        bracketSize:
          rawPlan.bracketSize,

        fixtures:
          operation.fixtures,

        eliteSeeds:
          rawPlan.eliteSeeds,

        groups:
          qualification.groups.map(
            (
              group,
            ) => ({
              id:
                group.id,
              name:
                group.name,
              qualifiers:
                group.qualifiers.map(
                  (
                    entry,
                    index,
                  ) => ({
                    position:
                      index +
                      1,
                    registrationId:
                      entry.id,
                    entryName:
                      entry.entryName,
                    points:
                      entry.points,
                    goalDifference:
                      entry.goalDifference,
                    goalsFor:
                      entry.goalsFor,
                  }),
                ),
            }),
          ),
      },

      error:
        null,
    };
  }


  private async createPlayoffFixtures(
    tx: Prisma.TransactionClient,
    tournamentId: string,
    blueprints: UniversalPlayoffBlueprint[],
    publishedAt?: Date,
  ) {
    const latest = await tx.fixture.findFirst({
      where: { tournamentId }, orderBy: { sequence: 'desc' }, select: { sequence: true },
    });
    let sequence = (latest?.sequence ?? 0) + 1;
    const fixtureIds = new Map<string, string>();

    for (const blueprint of blueprints) {
      const fixture = await tx.fixture.create({
        data: {
          fixtureCode: this.createFixtureCode(), tournamentId, sequence: sequence++,
          matchday: 'matchday' in blueprint ? blueprint.matchday as number | null : null,
          roundNumber: blueprint.roundNumber, roundName: blueprint.roundName,
          bracketPosition: blueprint.bracketPosition, phase: 'PLAYOFF', publishedAt,
          homeRegistrationId: blueprint.homeRegistrationId,
          awayRegistrationId: blueprint.awayRegistrationId,
        },
      });
      await this.createMatchForFixture(tx, tournamentId, fixture.id);
      fixtureIds.set(blueprint.key, fixture.id);
      await this.connectSources(tx, blueprint, fixture.id, fixtureIds);
    }
  }

  private async reseedExisting(
    tx: any,
    input: {
      userId:
        string;
      tournamentId:
        string;
      blueprints:
        UniversalPlayoffBlueprint[];
      seedOrder:
        string[];
    },
  ) {
    const old: ReseedFixtureRecord[] =
      await tx.fixture.findMany({
        where: {
          tournamentId:
            input.tournamentId,
          phase:
            'PLAYOFF',
        },
        orderBy: {
          sequence:
            'asc',
        },
        include: {
          match: {
            include: {
              _count: {
                select: {
                  resultSubmissions:
                    true,
                  statEvents:
                    true,
                  ocrExtractions:
                    true,
                  disputes:
                    true,
                },
              },
            },
          },
        },
      });


    if (
      old.length !==
      input.blueprints.length
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'RESEED_ROUNDS',
          message:
            'Existing playoff fixture count differs from the saved playoff format. Change the format only before playoff fixtures are created.',
        },
      });
    }


    const missingMatch =
      old.find(
        (
          fixture,
        ) =>
          !fixture.match,
      );


    if (
      missingMatch
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'RESEED_MATCH_MISSING',
          message:
            `Playoff update blocked: ${missingMatch.fixtureCode} is missing its match record.`,
        },
      });
    }


    const lockedFixture =
      old.find(
        (
          fixture,
        ) =>
          fixture.status !==
          'UNSCHEDULED',
      );


    if (
      lockedFixture
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'RESEED_ACTIVITY',
          message:
            `Playoff update blocked: ${lockedFixture.fixtureCode} has fixture status ${lockedFixture.status}.`,
        },
      });
    }


    const realActivity =
      old.find(
        (
          fixture,
        ) => {
          const match =
            fixture.match!;

          return (
            [
              'LIVE',
              'COMPLETED',
              'CANCELLED',
            ].includes(
              match.status,
            ) ||
            Boolean(
              match.confirmedResultSubmissionId,
            ) ||
            Object.values(
              match._count,
            ).some(
              (
                count,
              ) =>
                count >
                0,
            )
          );
        },
      );


    if (
      realActivity
    ) {
      const match =
        realActivity
          .match!;

      const reasons =
        [
          [
            'LIVE',
            'COMPLETED',
            'CANCELLED',
          ].includes(
            match.status,
          )
            ? `match status ${match.status}`
            : null,

          match
            .confirmedResultSubmissionId
            ? 'confirmed result'
            : null,

          match._count
            .resultSubmissions >
          0
            ? `${match._count.resultSubmissions} result submission(s)`
            : null,

          match._count
            .ocrExtractions >
          0
            ? `${match._count.ocrExtractions} OCR upload(s)`
            : null,

          match._count
            .disputes >
          0
            ? `${match._count.disputes} dispute(s)`
            : null,

          match._count
            .statEvents >
          0
            ? `${match._count.statEvents} stat event(s)`
            : null,
        ]
          .filter(
            Boolean,
          )
          .join(
            ', ',
          );


      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'RESEED_ACTIVITY',
          message:
            `Playoff update blocked by ${realActivity.fixtureCode}: ${reasons}. Existing results were not modified.`,
        },
      });
    }


    const currentEntrants =
      new Set(
        old.flatMap(
          (
            fixture,
          ) => [
            fixture.homeRegistrationId,
            fixture.awayRegistrationId,
          ],
        ).filter(
          (
            value,
          ): value is string =>
            Boolean(
              value,
            ),
        ),
      );


    if (
      currentEntrants.size !==
        input.seedOrder.length ||
      input.seedOrder.some(
        (
          id,
        ) =>
          !currentEntrants.has(
            id,
          ),
      )
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'RESEED_QUALIFIERS',
          message:
            'Qualified entries changed. Existing playoffs were not modified.',
        },
      });
    }


    const fixtureIds =
      new Map<
        string,
        string
      >();


    input.blueprints.forEach(
      (
        blueprint,
        index,
      ) => {
        fixtureIds.set(
          blueprint.key,
          old[
            index
          ]!.id,
        );
      },
    );


    const desired =
      this.desiredProgression(
        input.blueprints,
        fixtureIds,
      );


    const hasStalePrematchState =
      old.some(
        (
          fixture,
        ) =>
          Boolean(
            fixture.scheduledAt,
          ) ||
          Boolean(
            fixture.resultDeadlineAt,
          ) ||
          fixture.match!
            .status !==
            'UNSCHEDULED' ||
          Boolean(
            fixture.match!
              .homeReadyAt,
          ) ||
          Boolean(
            fixture.match!
              .awayReadyAt,
          ),
      );


    const alreadyMatches =
      !hasStalePrematchState &&
      input.blueprints.every(
        (
          blueprint,
          index,
        ) => {
          const current =
            old[
              index
            ]!;

          const progression =
            desired.get(
              current.id,
            )!;
          const desiredMatchday =
            'matchday' in blueprint ? (blueprint.matchday as number | null) : null;

          return (
            current.phase ===
              'PLAYOFF' &&
            (current.matchday ?? null) ===
              desiredMatchday &&
            current.homeRegistrationId ===
              blueprint.homeRegistrationId &&
            current.awayRegistrationId ===
              blueprint.awayRegistrationId &&
            current.roundNumber ===
              blueprint.roundNumber &&
            current.roundName ===
              blueprint.roundName &&
            current.bracketPosition ===
              blueprint.bracketPosition &&
            current.nextFixtureId ===
              progression.nextFixtureId &&
            current.nextSlot ===
              progression.nextSlot &&
            current.loserNextFixtureId ===
              progression.loserNextFixtureId &&
            current.loserNextSlot ===
              progression.loserNextSlot
          );
        },
      );


    if (
      alreadyMatches
    ) {
      return {
        fixtures:
          old.length,
        reseedChanged:
          false,
      };
    }


    const before =
      old.map(
        ({
          match:
            _match,
          ...fixture
        }) =>
          fixture,
      );


    for (
      const [
        index,
        blueprint,
      ] of input
        .blueprints
        .entries()
    ) {
      const current =
        old[
          index
        ]!;


      await tx.fixture.update({
        where: {
          id:
            current.id,
        },
        data: {
          phase:
            'PLAYOFF',
          matchday: 'matchday' in blueprint ? blueprint.matchday as number | null : null,
          homeRegistrationId:
            blueprint.homeRegistrationId,
          awayRegistrationId:
            blueprint.awayRegistrationId,
          roundNumber:
            blueprint.roundNumber,
          roundName:
            blueprint.roundName,
          bracketPosition:
            blueprint.bracketPosition,
          scheduledAt:
            null,
          resultDeadlineAt:
            null,
          status:
            'UNSCHEDULED',
          nextFixtureId:
            null,
          nextSlot:
            null,
          loserNextFixtureId:
            null,
          loserNextSlot:
            null,
        },
      });


      await tx.match.update({
        where: {
          fixtureId:
            current.id,
        },
        data: {
          status:
            'UNSCHEDULED',
          homeReadyAt:
            null,
          awayReadyAt:
            null,
        },
      });
    }


    for (
      const blueprint
      of input.blueprints
    ) {
      await this.connectSources(
        tx,
        blueprint,
        fixtureIds.get(
          blueprint.key,
        )!,
        fixtureIds,
      );
    }


    const after =
      await tx.fixture.findMany({
        where: {
          tournamentId:
            input.tournamentId,
          phase:
            'PLAYOFF',
        },
        orderBy: {
          sequence:
            'asc',
        },
      });


    await tx.auditLog.create({
      data: {
        actorUserId:
          input.userId,
        action:
          'PLAYOFFS_RESEEDED',
        targetType:
          'Tournament',
        targetId:
          input.tournamentId,
        scopeType:
          'TOURNAMENT',
        scopeId:
          input.tournamentId,
        beforeData:
          JSON.parse(
            JSON.stringify(
              before,
            ),
          ),
        afterData:
          JSON.parse(
            JSON.stringify(
              after,
            ),
          ),
      },
    });


    return {
      fixtures:
        old.length,
      reseedChanged:
        true,
    };
  }


  private desiredProgression(
    blueprints:
      UniversalPlayoffBlueprint[],
    fixtureIds:
      Map<
        string,
        string
      >,
  ) {
    const desired =
      new Map<
        string,
        {
          nextFixtureId:
            string |
            null;
          nextSlot:
            'HOME' |
            'AWAY' |
            null;
          loserNextFixtureId:
            string |
            null;
          loserNextSlot:
            'HOME' |
            'AWAY' |
            null;
        }
      >();


    for (
      const fixtureId
      of fixtureIds.values()
    ) {
      desired.set(
        fixtureId,
        {
          nextFixtureId:
            null,
          nextSlot:
            null,
          loserNextFixtureId:
            null,
          loserNextSlot:
            null,
        },
      );
    }


    for (
      const blueprint
      of blueprints
    ) {
      const targetId =
        fixtureIds.get(
          blueprint.key,
        )!;


      this.applyDesiredSource(
        desired,
        fixtureIds,
        blueprint.homeSource,
        targetId,
        'HOME',
      );

      this.applyDesiredSource(
        desired,
        fixtureIds,
        blueprint.awaySource,
        targetId,
        'AWAY',
      );
    }


    return desired;
  }


  private applyDesiredSource(
    desired:
      Map<
        string,
        {
          nextFixtureId:
            string |
            null;
          nextSlot:
            'HOME' |
            'AWAY' |
            null;
          loserNextFixtureId:
            string |
            null;
          loserNextSlot:
            'HOME' |
            'AWAY' |
            null;
        }
      >,
    fixtureIds:
      Map<
        string,
        string
      >,
    source:
      PlayoffSourceRef |
      null,
    targetId:
      string,
    targetSlot:
      'HOME' |
      'AWAY',
  ) {
    if (
      !source
    ) {
      return;
    }


    const sourceId =
      fixtureIds.get(
        source.key,
      );


    if (
      !sourceId
    ) {
      throw new Error(
        `Missing source fixture: ${source.key}`,
      );
    }


    const record =
      desired.get(
        sourceId,
      )!;


    if (
      source.outcome ===
      'WINNER'
    ) {
      record.nextFixtureId =
        targetId;
      record.nextSlot =
        targetSlot;
    } else {
      record.loserNextFixtureId =
        targetId;
      record.loserNextSlot =
        targetSlot;
    }
  }


  private async connectSources(
    tx: any,
    blueprint:
      UniversalPlayoffBlueprint,
    fixtureId:
      string,
    fixtureIds:
      Map<
        string,
        string
      >,
  ) {
    await this.connectSource(
      tx,
      blueprint.homeSource,
      fixtureId,
      'HOME',
      fixtureIds,
    );

    await this.connectSource(
      tx,
      blueprint.awaySource,
      fixtureId,
      'AWAY',
      fixtureIds,
    );
  }


  private async connectSource(
    tx: any,
    source:
      PlayoffSourceRef |
      null,
    targetFixtureId:
      string,
    targetSlot:
      'HOME' |
      'AWAY',
    fixtureIds:
      Map<
        string,
        string
      >,
  ) {
    if (
      !source
    ) {
      return;
    }


    const sourceId =
      fixtureIds.get(
        source.key,
      );


    if (
      !sourceId
    ) {
      throw new Error(
        `Missing source fixture: ${source.key}`,
      );
    }


    await tx.fixture.update({
      where: {
        id:
          sourceId,
      },
      data:
        source.outcome ===
        'WINNER'
          ? {
              nextFixtureId:
                targetFixtureId,
              nextSlot:
                targetSlot,
            }
          : {
              loserNextFixtureId:
                targetFixtureId,
              loserNextSlot:
                targetSlot,
            },
    });
  }


  private buildQualification(
    input: {
      source:
        string;
      tournament:
        any;
      groups:
        Array<{
          id:
            string;
          name:
            string;
          position:
            number;
        }>;
      entries:
        RankedEntry[];
      dto:
        GeneratePlayoffsDto;
    },
  ) {
    if (
      input.source ===
      'GROUP_QUALIFIERS'
    ) {
      if (
        input.groups.length <
        2
      ) {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code:
              'GROUPS_REQUIRED',
            message:
              'Group-qualifier playoffs require at least two groups. Use Overall Standings for a single-group Tournament.',
          },
        });
      }


      const qualifiersPerGroup =
        input.tournament
          .qualifiersPerGroup ??
        input.dto
          .qualifiersPerGroup;


      if (
        !Number.isInteger(
          qualifiersPerGroup,
        ) ||
        qualifiersPerGroup <
          1
      ) {
        throw new BadRequestException({
          success: false,
          data: null,
          error: {
            code:
              'INVALID_QUALIFIER_COUNT',
            message:
              'Choose at least one qualifier from each group.',
          },
        });
      }


      const rankedGroups:
        RankedGroup[] =
        input.groups.map(
          (
            group,
          ) => {
            const groupEntries =
              input.entries
                .filter(
                  (
                    entry,
                  ) =>
                    entry.groupId ===
                    group.id,
                )
                .sort(
                  (
                    left,
                    right,
                  ) =>
                    this.comparePerformance(
                      left,
                      right,
                    ),
                );


            if (
              groupEntries.length <
              qualifiersPerGroup
            ) {
              throw new ConflictException({
                success: false,
                data: null,
                error: {
                  code:
                    'NOT_ENOUGH_GROUP_ENTRIES',
                  message:
                    `${group.name} has ${groupEntries.length} approved entries but ${qualifiersPerGroup} qualifiers are configured.`,
                },
              });
            }


            return {
              id:
                group.id,
              name:
                group.name,
              position:
                group.position,
              qualifiers:
                groupEntries.slice(
                  0,
                  qualifiersPerGroup,
                ),
            };
          },
        );


      return {
        entries:
          rankedGroups.flatMap(
            (
              group,
            ) =>
              group.qualifiers,
          ),
        groups:
          rankedGroups,
        qualifiersPerGroup,
      };
    }


    const qualifierTotal =
      input.tournament
        .playoffQualifiersTotal ??
      input.entries.length;


    if (
      !Number.isInteger(
        qualifierTotal,
      ) ||
      qualifierTotal <
        2 ||
      qualifierTotal >
        input.entries.length
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code:
            'INVALID_PLAYOFF_QUALIFIER_TOTAL',
          message:
            `Playoff qualifier total must be between 2 and ${input.entries.length}.`,
        },
      });
    }


    const ranked =
      this.rankEntries(
        input.entries,
        input.tournament
          .playoffSeedingBasis,
      ).slice(
        0,
        qualifierTotal,
      );


    return {
      entries:
        ranked,
      groups:
        [] as RankedGroup[],
      qualifiersPerGroup:
        null,
    };
  }


  private resolveSeedOrder(
    input: {
      entries:
        RankedEntry[];
      groups:
        RankedGroup[];
      seedingBasis:
        string;
      format:
        string;
      source:
        string;
    },
  ) {
    if (
      input.format ===
        'PROTECTED_SEED' &&
      input.groups.length >
        1 &&
      (
        input.seedingBasis ===
          'AUTO' ||
        input.seedingBasis ===
          'GROUP_POSITION'
      )
    ) {
      return buildPlayoffSeedPlan(
        input.groups.map(
          (
            group,
          ) => ({
            id:
              group.id,
            position:
              group.position,
            qualifiers:
              group.qualifiers.map(
                (
                  entry,
                ) => ({
                  id:
                    entry.id,
                }),
              ),
          }),
        ),
      ).seedOrder;
    }


    if (
      input.groups.length >
        1 &&
      input.seedingBasis ===
        'GROUP_POSITION'
    ) {
      const orderedGroups =
        [
          ...input.groups,
        ].sort(
          (
            left,
            right,
          ) =>
            left.position -
            right.position,
        );

      const maximumRank =
        Math.max(
          ...orderedGroups.map(
            (
              group,
            ) =>
              group.qualifiers.length,
          ),
        );

      const seeded:
        string[] =
        [];

      for (
        let rank =
          0;
        rank <
        maximumRank;
        rank++
      ) {
        for (
          const group
          of orderedGroups
        ) {
          const entry =
            group.qualifiers[
              rank
            ];

          if (
            entry
          ) {
            seeded.push(
              entry.id,
            );
          }
        }
      }

      return seeded;
    }


    const effectiveSeeding =
      input.seedingBasis ===
        'AUTO'
        ? input.source ===
            'DIRECT_ENTRIES'
          ? 'MANUAL'
          : 'OVERALL_PERFORMANCE'
        : input.seedingBasis;


    return this.rankEntries(
      input.entries,
      effectiveSeeding,
    ).map(
      (
        entry,
      ) =>
        entry.id,
    );
  }


  private rankEntries(
    entries:
      RankedEntry[],
    seedingBasis:
      string,
  ) {
    if (
      seedingBasis ===
      'RANDOM'
    ) {
      return this.shuffle(
        entries,
      );
    }


    if (
      seedingBasis ===
      'MANUAL'
    ) {
      return [
        ...entries,
      ].sort(
        (
          left,
          right,
        ) =>
          left.sortOrder -
            right.sortOrder ||
          left.createdAt.getTime() -
            right.createdAt.getTime() ||
          left.id.localeCompare(
            right.id,
          ),
      );
    }


    if (
      seedingBasis ===
        'GROUP_POSITION'
    ) {
      return [
        ...entries,
      ].sort(
        (
          left,
          right,
        ) =>
          (
            left.groupPosition ??
            Number.MAX_SAFE_INTEGER
          ) -
            (
              right.groupPosition ??
              Number.MAX_SAFE_INTEGER
            ) ||
          this.comparePerformance(
            left,
            right,
          ),
      );
    }


    return [
      ...entries,
    ].sort(
      (
        left,
        right,
      ) =>
        this.comparePerformance(
          left,
          right,
        ),
    );
  }


  private comparePerformance(
    left:
      RankedEntry,
    right:
      RankedEntry,
  ) {
    if (left.uclRank !== undefined && right.uclRank !== undefined) return left.uclRank - right.uclRank;
    return (
      right.points -
        left.points ||
      right.goalDifference -
        left.goalDifference ||
      right.goalsFor -
        left.goalsFor ||
      right.wins -
        left.wins ||
      left.entryName.localeCompare(
        right.entryName,
      ) ||
      left.id.localeCompare(
        right.id,
      )
    );
  }


  private resolvePlayoffSource(
    configured:
      string,
    competitionFormat:
      string,
    groupMode:
      string,
    groupCount:
      number,
  ) {
    if (
      configured !==
      'AUTO'
    ) {
      return configured;
    }


    if (
      competitionFormat ===
        'SINGLE_ELIMINATION'
    ) {
      return 'DIRECT_ENTRIES';
    }


    if (
      groupMode ===
        'MULTIPLE_GROUPS' &&
      groupCount >
        1
    ) {
      return 'GROUP_QUALIFIERS';
    }


    return 'OVERALL_STANDINGS';
  }


  private async assertStageComplete(
    tournamentId:
      string,
  ) {
    const [
      stageFixtures,
      incomplete,
    ] =
      await Promise.all([
        this.prisma.fixture.count({
          where: {
            tournamentId,
            phase:
              'STAGE',
          },
        }),

        this.prisma.fixture.count({
          where: {
            tournamentId,
            phase:
              'STAGE',
            status: {
              notIn: [
                'COMPLETED',
                'CANCELLED',
              ],
            },
          },
        }),
      ]);


    if (
      stageFixtures ===
      0
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'STAGE_FIXTURES_REQUIRED',
          message:
            'Generate and complete the Tournament stage before creating playoffs.',
        },
      });
    }


    if (
      incomplete >
      0
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'STAGE_NOT_COMPLETED',
          message:
            `${incomplete} stage fixture(s) are still incomplete.`,
        },
      });
    }
  }


  private async loadApprovedEntries(
    client:
      any,
    tournamentId:
      string,
    competitionFormat?: string,
  ): Promise<
    RankedEntry[]
  > {
    const rows =
      await client.tournamentRegistration.findMany({
        where: {
          tournamentId,
          status:
            'APPROVED',
        },
        orderBy: [
          {
            sortOrder:
              'asc',
          },
          {
            createdAt:
              'asc',
          },
        ],
        include: {
          standing:
            true,
          group: {
            select: {
              position:
                true,
            },
          },
        },
      });


    const entries: RankedEntry[] = rows.map(
      (
        registration:
          any,
      ) => ({
        id:
          registration.id,
        entryName:
          registration.entryName ??
          'Tournament Entry',
        groupId:
          registration.groupId,
        groupPosition:
          registration.group
            ?.position ??
          null,
        sortOrder:
          registration.sortOrder,
        createdAt:
          new Date(
            registration.createdAt,
          ),
        points:
          registration.standing
            ?.points ??
          0,
        goalDifference:
          registration.standing
            ?.goalDifference ??
          0,
        goalsFor:
          registration.standing
            ?.goalsFor ??
          0,
        wins:
          registration.standing
            ?.wins ??
          0,
      }),
    );
    if (competitionFormat === 'UCL_CUP') {
      const fixtures = await client.fixture.findMany({
        where: { tournamentId, phase: 'STAGE', status: 'COMPLETED' },
        include: { match: { include: { confirmedResult: true } } },
      });
      const adjustmentRows = client.tournamentStandingAdjustment?.findMany
        ? await client.tournamentStandingAdjustment.findMany({
            where: { tournamentId, revokedAt: null },
            select: { registrationId: true, matchId: true, pointsDelta: true, goalsForDelta: true, goalsAgainstDelta: true },
          })
        : [];
      const adjustmentsByMatch = groupAdjustmentsByMatch(adjustmentRows);
      const appliedMatchIds = new Set<string>();
      const canonicalFixtures = deduplicateFixtureRecords(fixtures, competitionFormat);
      const ranked = rankUclEntries(entries.map(entry => ({ id: entry.id, seed: entry.sortOrder })),
        canonicalFixtures.filter(isCanonicalCompletedFixture).filter((fixture: any) => fixture.homeRegistrationId && fixture.awayRegistrationId)
          .map((fixture: any) => {
            const matchId = fixture.match?.id;
            if (matchId) appliedMatchIds.add(matchId);
            const official = resolveOfficialMatchScore(
              fixture.match.confirmedResult.homeScore,
              fixture.match.confirmedResult.awayScore,
              fixture.homeRegistrationId,
              fixture.awayRegistrationId,
              matchId ? adjustmentsByMatch.get(matchId) : undefined,
            );
            return {
              homeId: fixture.homeRegistrationId, awayId: fixture.awayRegistrationId,
              homeScore: official.homeScore, awayScore: official.awayScore,
            };
          }),
        summarizeStandingAdjustments(adjustmentRows, appliedMatchIds));
      const positions = new Map(ranked.map((entry, index) => [entry.id, index]));
      entries.forEach(entry => { entry.uclRank = positions.get(entry.id); });
    }
    return entries;
  }


  private entryFingerprint(
    entries:
      RankedEntry[],
  ) {
    return [
      ...entries,
    ]
      .sort(
        (
          left,
          right,
        ) =>
          left.id.localeCompare(
            right.id,
          ),
      )
      .map(
        (
          entry,
        ) =>
          [
            entry.id,
            entry.groupId ??
              '',
            entry.groupPosition ??
              '',
            entry.sortOrder,
            entry.points,
            entry.goalDifference,
            entry.goalsFor,
            entry.wins,
            entry.uclRank ?? '',
          ].join(
            ':',
          ),
      )
      .join(
        '|',
      );
  }


  private shuffle<T>(
    values:
      T[],
  ) {
    const shuffled = [
      ...values,
    ];


    for (
      let index =
        shuffled.length -
        1;
      index >
      0;
      index--
    ) {
      const other =
        randomInt(
          0,
          index +
            1,
        );


      [
        shuffled[
          index
        ],
        shuffled[
          other
        ],
      ] = [
        shuffled[
          other
        ]!,
        shuffled[
          index
        ]!,
      ];
    }


    return shuffled;
  }


  private async createMatchForFixture(
    client:
      any,
    tournamentId:
      string,
    fixtureId:
      string,
  ) {
    const match =
      await client.match.create({
        data: {
          tournamentId,
          fixtureId,
        },
      });


    const matchCode =
      `FCA-M-${String(
        match.serialNumber,
      ).padStart(
        6,
        '0',
      )}`;


    return client.match.update({
      where: {
        id:
          match.id,
      },
      data: {
        matchCode,
      },
    });
  }


  private createFixtureCode() {
    return `FCA-F-${randomUUID()
      .replaceAll(
        '-',
        '',
      )
      .slice(
        0,
        10,
      )
      .toUpperCase()}`;
  }


  private tournamentNotFound() {
    return new NotFoundException({
      success: false,
      data: null,
      error: {
        code:
          'TOURNAMENT_NOT_FOUND',
        message:
          'Tournament could not be found.',
      },
    });
  }
}
