import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { AuthorizationService } from '../security/authorization.service.js';
import { RedisCacheService } from '../security/redis-cache.service.js';
import { readDuoProgress } from '../results/duo-progress.js';
import { parseDuoGames } from '../results/duo-aggregate.js';
import { fixturePairKey } from '../tournaments/fixture-deduplication.js';
import { awardFantasyPodiumCoins } from '../experience/coin-economy.js';
import type { FantasyContestDetail, FantasyContestCard, FantasyEntrySquadPick, FantasyEntrySquadView, FantasyPosition, FantasyRoundView, FantasySquadView, FantasyLeaderboard, FantasyRules, FantasyTransferWindow } from './fantasy.contract.js';
import type { CreateFantasyContestDto, CreateFantasyRoundDto, DeleteFantasyDto, ExtendFantasyRoundDeadlineDto, ForceDeleteFantasyDto, UpdateFantasyContestDto, UpdateFantasyLiveRulesDto, UpdateFantasyPlayerPositionsDto, UpdateFantasyRoundDto, SaveFantasySquadDto, FantasyContestActionDto, FantasyRoundActionDto, AttachFantasyRoundFixturesDto } from './fantasy.dto.js';
import { FANTASY_RULES, MIN_COST_INDETERMINATE, assignClubPositions, calibratePlayerPrices, canonicalFantasyFixtures, fixtureAssetPoints, hash, liveFixtureAssetPoints, minClubCapCost, minConstrainedSquadCost, minFormationCost, picksFrom, playerSnapshotsFrom, record, resolveFantasyRules, scoreSquad, squadFormation, validateSelection, valueAsset, valuePlayer, type AssetRound, type HistoryGame, type LiveScoringFixture, type PlayerValuationSnapshot } from './fantasy.engine.js';

const person = { id: true, fullName: true, player: { select: { profileImageUrl: true, identity: { select: { inGameName: true } } } } } as const;
const registrationInclude = { members: { include: { user: { select: person } } } } as const;
const fixtureInclude = { match: { include: { confirmedResult: { include: { statEvents: { orderBy: { id: 'asc' } } } }, disputes: { select: { status: true } }, resultSubmissions: { where: { status: 'PENDING_VERIFICATION' }, select: { id: true } } } } } as const;
const contestInclude = {
  tournament: { include: { league: { select: { name: true } } } },
  assets: { include: { registration: { include: registrationInclude } } },
  rounds: { orderBy: { number: 'asc' }, include: { fixtures: { include: { fixture: { include: fixtureInclude } } }, valuations: true } },
  entries: { include: { manager: { select: person }, squads: true, transfers: { orderBy: { createdAt: 'desc' } } } },
} as const satisfies Prisma.FantasyContestInclude;
type Contest = Prisma.FantasyContestGetPayload<{ include: typeof contestInclude }>;
type Round = Contest['rounds'][number];
type Squad = Contest['entries'][number]['squads'][number];
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const ok = <T>(data: T) => ({ success: true as const, data, error: null });
const nameOf = (user: { fullName: string; player?: { identity?: { inGameName: string } | null } | null }) => user.player?.identity?.inGameName || user.fullName;
const safeDuoGameCount = (raw: unknown): number => { try { return readDuoProgress(raw).games.length; } catch { return 0; } };
const rosterKey = (memberIds: string[]) => [...memberIds].sort((a, b) => a.localeCompare(b)).join(',');

export function computeFantasyRankMap(
  rows: Array<{ entryId: string; points: number }>,
): Map<string, number> {
  const sorted = [...rows].sort((a, b) => b.points - a.points || a.entryId.localeCompare(b.entryId));
  const ranks = new Map<string, number>();
  let currentRank = 0;
  for (let i = 0; i < sorted.length; i++) {
    currentRank = i > 0 && sorted[i].points === sorted[i - 1].points ? currentRank : i + 1;
    ranks.set(sorted[i].entryId, currentRank);
  }
  return ranks;
}

export function computeFantasyTransferWindow(
  rulesInput: unknown,
  rounds: Array<{ id: string; number: number; deadlineAt: Date }>,
  round: { id: string; number: number; deadlineAt: Date } | undefined,
  entry: {
    squads?: Array<{ roundId: string; lockedAt: Date | null; createdAt: Date; transfersUsed?: number }>;
    transfers?: Array<{ roundId: string; outgoingAssetIds: string[]; incomingAssetIds: string[]; createdAt: Date }>;
  } | undefined,
  unavailableCount: number,
  now: Date,
): FantasyTransferWindow {
  const rules = resolveFantasyRules(rulesInput);
  const cadence = rules.transferCadence ?? 'WEEKLY';
  const synchronizedWindow = rules.autoCreateRounds === 'CONTINUOUS_WEEKLY' && rules.weeklyWindowMode === 'FIXED_24H';
  if (!round || !entry || cadence === 'EVERY_ROUND' || synchronizedWindow) {
    return { cadence, allowed: true, emergencyOnly: false, reason: null, nextChangeAt: null, nextChangeRoundNumber: null, lastChangedAt: null, lastChangedRoundNumber: null };
  }
  const roundNumberById = new Map((rounds ?? []).map(item => [item.id, item.number]));
  const roundById = new Map((rounds ?? []).map(item => [item.id, item]));
  const priorSquads = (entry.squads ?? []).filter(sq => (roundNumberById.get(sq.roundId) ?? Infinity) < round.number)
    .sort((a, b) => (roundNumberById.get(a.roundId) ?? 0) - (roundNumberById.get(b.roundId) ?? 0));
  if (!priorSquads.length) {
    return { cadence, allowed: true, emergencyOnly: false, reason: null, nextChangeAt: null, nextChangeRoundNumber: null, lastChangedAt: null, lastChangedRoundNumber: null };
  }
  const priorSquadByRoundId = new Map(priorSquads.map(sq => [sq.roundId, sq]));
  // Forced/emergency-only replacement rounds record transfersUsed === 0 on FantasySquad
  // and must not reset the WEEKLY / EVERY_5_ROUNDS transfer lock.
  const priorTransfers = (entry.transfers ?? []).filter(tr => {
    if ((roundNumberById.get(tr.roundId) ?? Infinity) >= round.number) return false;
    if (tr.outgoingAssetIds.length === 0 && tr.incomingAssetIds.length === 0) return false;
    const sq = priorSquadByRoundId.get(tr.roundId);
    if (sq && sq.transfersUsed === 0) return false;
    return true;
  }).sort((a, b) => (roundNumberById.get(b.roundId) ?? 0) - (roundNumberById.get(a.roundId) ?? 0) || b.createdAt.getTime() - a.createdAt.getTime());
  const anchorSquad = priorTransfers.length ? (priorSquads.find(sq => sq.roundId === priorTransfers[0].roundId) ?? priorSquads[0]) : priorSquads[0];
  const anchorRound = roundById.get(anchorSquad.roundId);
  const anchorRoundNumber = anchorRound?.number ?? 1;
  const anchorAt = priorTransfers[0]?.createdAt ?? anchorSquad.lockedAt ?? anchorRound?.deadlineAt ?? anchorSquad.createdAt ?? now;
  if (cadence === 'EVERY_5_ROUNDS') {
    const intervalRounds = rules.transferIntervalRounds ?? 5;
    const nextChangeRoundNumber = anchorRoundNumber + intervalRounds;
    const allowed = round.number >= nextChangeRoundNumber;
    const emergencyOnly = !allowed && unavailableCount > 0;
    const reason = allowed ? null : emergencyOnly
      ? `Team changes unlock every ${intervalRounds} rounds (Round ${nextChangeRoundNumber}). You can still replace unavailable picks for free.`
      : `Your squad is locked for ${intervalRounds} rounds. Next full team change opens in Round ${nextChangeRoundNumber}.`;
    return { cadence, allowed, emergencyOnly, reason, nextChangeAt: null, nextChangeRoundNumber, lastChangedAt: anchorAt.toISOString(), lastChangedRoundNumber: anchorRoundNumber };
  }
  const intervalDays = rules.transferIntervalDays ?? 7;
  const nextChangeDate = new Date(anchorAt.getTime() + intervalDays * 86_400_000);
  const allowed = now.getTime() >= nextChangeDate.getTime();
  const emergencyOnly = !allowed && unavailableCount > 0;
  const readable = `${nextChangeDate.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} IST`;
  const reason = allowed ? null : emergencyOnly
    ? `Weekly team lock active until ${readable}. You can replace unavailable picks for free.`
    : `Weekly team lock active. Your squad carries over automatically; next team change opens on ${readable}.`;
  return { cadence, allowed, emergencyOnly, reason, nextChangeAt: nextChangeDate.toISOString(), nextChangeRoundNumber: null, lastChangedAt: anchorAt.toISOString(), lastChangedRoundNumber: anchorRoundNumber };
}

@Injectable()
export class FantasyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}
  private invalidateBallonCache() {
    void this.cache?.delByPrefix('ballon:v1:').catch(() => {});
  }
  private enabled() { return process.env.FANTASY_ENABLED === 'true'; }
  private requireEnabled() { if (!this.enabled()) throw new NotFoundException('Arena Fantasy is not available yet.'); }
  private tournamentPlayable(contest: Pick<Contest, 'tournament' | 'rules'>) {
    const allowPre = resolveFantasyRules(contest.rules).allowPreFixtureRounds === true;
    return allowPre ? ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'ACTIVE'].includes(contest.tournament.status) : contest.tournament.status === 'ACTIVE';
  }
  private requireStartedTournament(contest: Pick<Contest, 'tournament' | 'rules'>) {
    if (!this.tournamentPlayable(contest)) throw new ConflictException('Start the tournament before opening Fantasy or selecting a squad. You can prepare its draft contest and rounds beforehand.');
  }
  private async scope(userId: string): Promise<Prisma.TournamentWhereInput> {
    if (await this.authorization.isSuperAdmin(userId)) return {};
    // Match the existing tournament area's league membership boundary. Public
    // tournament metadata alone does not grant access to fantasy member data.
    return { OR: [{ league: { members: { some: { userId } } } }, { createdByUserId: userId },
      { admins: { some: { userId } } }, { league: { admins: { some: { userId, role: 'OWNER' } } } }] };
  }
  private async access(userId: string, contestId: string, manage = false) {
    this.requireEnabled();
    const contest = await this.prisma.fantasyContest.findFirst({ where: { id: contestId, tournament: await this.scope(userId) }, select: { tournamentId: true } });
    if (!contest) throw new NotFoundException('Fantasy contest could not be found.');
    if (manage) await this.authorization.assertCanManageTournamentPermission(userId, contest.tournamentId, 'MANAGE_SETTINGS');
    return contest;
  }
  private async load(tx: Prisma.TransactionClient, id: string) {
    const contest = await tx.fantasyContest.findUnique({ where: { id }, include: contestInclude });
    if (!contest) throw new NotFoundException('Fantasy contest could not be found.');
    return contest;
  }
  private async locked<T>(id: string, work: (tx: Prisma.TransactionClient, contest: Contest, now: Date) => Promise<T>) {
    return this.prisma.$transactionWithRetry(async tx => {
      await tx.$queryRaw`SELECT id FROM fantasy_contests WHERE id = ${id}::uuid FOR UPDATE`;
      const [{ now }] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
      const contest = await this.load(tx, id);
      return work(tx, contest, now);
    }, { isolationLevel: 'Serializable', timeout: 30000 });
  }
  private roundView(round: Round): FantasyRoundView {
    return { id: round.id, number: round.number, name: round.name, deadlineAt: round.deadlineAt.toISOString(), status: round.status,
      squadSize: round.squadSize, fixtureIds: round.fixtures.map(item => item.fixtureId), fixtureCount: round.fixtures.length,
      revision: round.revision, lastScoredAt: round.lastScoredAt?.toISOString() ?? null, lockedAt: round.lockedAt?.toISOString() ?? null };
  }
  private card(contest: Contest, userId: string): FantasyContestCard {
    const current = contest.rounds.find(round => round.status === 'OPEN' || round.status === 'LOCKED') ?? [...contest.rounds].reverse().find(round => round.status !== 'DRAFT') ?? null;
    const rules = resolveFantasyRules(contest.rules);
    return { id: contest.id, tournamentId: contest.tournamentId, name: contest.name, status: contest.status, mode: contest.tournament.mode,
      tournamentName: contest.tournament.name, tournamentLogoUrl: contest.tournament.logoUrl, leagueName: contest.tournament.league.name,
      budget: contest.budget, squadSize: contest.squadSize, managerCount: contest.entries.length,
      currentRound: current ? this.roundView(current) : null, joined: contest.entries.some(entry => entry.managerUserId === userId),
      transferCadence: rules.transferCadence, selectionMode: rules.selectionMode,
      autoCreateRounds: rules.autoCreateRounds };
  }
  private transferWindowOf(contest: Pick<Contest, 'rules' | 'rounds'>, round: Round | undefined, entry: Contest['entries'][number] | undefined,
    unavailableIds: Set<string>, now: Date): FantasyTransferWindow {
    return computeFantasyTransferWindow(contest.rules, contest.rounds, round, entry, unavailableIds.size, now);
  }
  private squadView(squad: Squad, name: string, contest: Contest): FantasySquadView {
    const round = contest.rounds.find(item => item.id === squad.roundId)!;
    return { id: squad.id, roundId: squad.roundId, name, picks: picksFrom(squad.picks), assetIds: picksFrom(squad.picks).map(pick => pick.assetId),
      captainAssetId: squad.captainAssetId, viceCaptainAssetId: squad.viceCaptainAssetId, budgetUsed: squad.budgetUsed, revision: squad.revision,
      transfersUsed: squad.transfersUsed, freeTransfersRemaining: Math.max(0, contest.freeTransfers - squad.transfersUsed),
      transferPenalty: squad.transferPenaltyPoints / 100, points: squad.points / 100,
      locked: Boolean(squad.lockedAt) || round.status !== 'OPEN' || round.deadlineAt.getTime() <= Date.now() || contest.status !== 'OPEN',
      breakdown: squad.breakdown as unknown as FantasySquadView['breakdown'] };
  }
  private async adminParticipant(userId: string, tournamentId: string) {
    const tournament = await this.prisma.tournament.findUniqueOrThrow({ where: { id: tournamentId }, select: { leagueId: true } });
    const permChecks = await Promise.all([
      this.authorization.hasTournamentPermission(userId, tournamentId, 'VERIFY_SCORES'),
      this.authorization.hasTournamentPermission(userId, tournamentId, 'MANAGE_RESULTS'),
      this.authorization.hasTournamentPermission(userId, tournamentId, 'MANAGE_SETTINGS'),
    ]);
    if (permChecks.some(Boolean)) return true;
    const roleChecks = await Promise.all([
      this.authorization.hasScopedRole(userId, 'MATCH_OFFICIAL', 'TOURNAMENT', tournamentId),
      this.authorization.hasScopedRole(userId, 'MATCH_OFFICIAL', 'LEAGUE', tournament.leagueId),
    ]);
    return roleChecks.some(Boolean);
  }
  /** Strict result-admin exclusion applies unless contest rules explicitly enable allowAdminParticipation. */
  private async administratorManagers(tx: Prisma.TransactionClient, contest: Contest) {
    if (resolveFantasyRules(contest.rules).allowAdminParticipation === true) return new Set<string>();
    const users = await tx.user.findMany({ where: {
      fantasyEntries: { some: { contestId: contest.id } },
      OR: [
        { role: 'SUPER_ADMIN' }, { id: contest.tournament.createdByUserId },
        { leagueAdminRoles: { some: { leagueId: contest.tournament.leagueId, role: 'OWNER' } } },
        { tournamentAdminRoles: { some: { tournamentId: contest.tournamentId, OR: [
          { role: 'OWNER' }, { permissions: { hasSome: ['VERIFY_SCORES', 'MANAGE_RESULTS', 'MANAGE_SETTINGS'] } },
        ] } } },
        { roleAssignments: { some: { role: { in: ['TOURNAMENT_ADMIN', 'MATCH_OFFICIAL'] }, OR: [
          { scopeType: 'TOURNAMENT', scopeId: contest.tournamentId },
          { scopeType: 'LEAGUE', scopeId: contest.tournament.leagueId },
        ] } } },
      ],
    }, select: { id: true } });
    return new Set(users.map(user => user.id));
  }
  private async log(tx: Prisma.TransactionClient, contest: { id: string; tournamentId: string }, action: string, actor: string | null, metadata: unknown) {
    await tx.auditLog.create({ data: { actorUserId: actor, action: `FANTASY_${action}`, targetType: 'FantasyContest', targetId: contest.id,
      scopeType: 'TOURNAMENT', scopeId: contest.tournamentId, metadata: json(metadata) } });
  }

  private managementVersion(contest: Contest) {
    return hash({ updatedAt: contest.updatedAt, name: contest.name, status: contest.status, budget: contest.budget,
      squadSize: contest.squadSize, freeTransfers: contest.freeTransfers, transferPenalty: contest.transferPenalty, rules: contest.rules,
      managers: contest.entries.map(entry => entry.id).sort(), rounds: contest.rounds.map(round => [round.id, round.number,
        round.name, round.status, round.deadlineAt, round.squadSize, round.revision, round.fixtures.map(item => item.fixtureId).sort()]) });
  }
  private assertManagementVersion(contest: Contest, version?: string, required = false) {
    if (required && !version) throw new BadRequestException('Refresh the admin page before changing this contest.');
    if (version !== undefined && version !== this.managementVersion(contest)) throw new ConflictException('This contest has changed. Refresh its admin page and review the latest details before trying again.');
  }
  private deleteBlockedReason(contest: Contest, now: Date) {
    if (contest.entries.length) return 'Managers have already joined. Cancel the contest to close selections while preserving their squads and points.';
    if (contest.status === 'COMPLETED' || contest.rounds.some(round => ['LOCKED', 'FINALIZED'].includes(round.status) ||
      round.lockedAt || round.finalizedAt || round.lastScoredAt || (round.status === 'OPEN' && (round.deadlineAt <= now || round.fixtures.some(item =>
        ['LIVE', 'COMPLETED'].includes(item.fixture.status) || ['LIVE', 'COMPLETED'].includes(item.fixture.match?.status ?? '') || item.fixture.match?.confirmedResultSubmissionId ||
        (item.fixture.scheduledAt && item.fixture.scheduledAt <= now) || safeDuoGameCount(item.fixture.match?.duoGameProgress) > 0))))) return 'Started or completed round history must be retained. This contest cannot be deleted.';
    return null;
  }
  private canDeleteRound(contest: Contest, round: Round) {
    return !['COMPLETED', 'CANCELLED'].includes(contest.status) && round.status === 'DRAFT' && !round.openedAt &&
      !round.lockedAt && !round.finalizedAt && !round.lastScoredAt && !round.valuations.length &&
      !contest.entries.some(entry => entry.squads.some(squad => squad.roundId === round.id)) &&
      contest.rounds.every(later => later.number <= round.number || (later.status === 'DRAFT' && !later.openedAt && !later.lockedAt && !later.finalizedAt && !later.lastScoredAt && !later.valuations.length));
  }
  private management(contest: Contest, now: Date): NonNullable<FantasyContestDetail['management']> {
    const deleteBlockedReason = this.deleteBlockedReason(contest, now);
    const publishBlockedReason = !this.tournamentPlayable(contest) ? 'Start the official tournament (or enable pre-fixture launch in Draft settings) before opening Fantasy.' :
      contest.status === 'DRAFT' && !contest.rounds.length ? 'Prepare the opening round before publishing this contest.' :
      contest.status === 'DRAFT' && contest.rounds[0].deadlineAt <= now ? 'Set a future opening-round deadline before publishing.' : null;
    return { version: this.managementVersion(contest), canEditSettings: contest.status === 'DRAFT' && !contest.entries.length && contest.rounds.every(round => round.status === 'DRAFT'), canDelete: deleteBlockedReason === null,
      deleteBlockedReason, deletableRoundIds: contest.rounds.filter(round => this.canDeleteRound(contest, round)).map(round => round.id), publishBlockedReason };
  }
  private confirmRemoval(contest: Contest, name: string, dto: DeleteFantasyDto) {
    this.assertManagementVersion(contest, dto.expectedVersion, true);
    if (dto.confirmationName.trim() !== name) throw new BadRequestException('Type the exact name shown in the confirmation.');
    if (dto.reason.trim().length < 8) throw new BadRequestException('Provide a reason of at least eight characters for the audit trail.');
  }

  async updateContest(userId: string, id: string, dto: UpdateFantasyContestDto) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest) => {
      this.assertManagementVersion(contest, dto.expectedVersion, true);
      if (contest.status !== 'DRAFT' || contest.entries.length || contest.rounds.some(round => round.status !== 'DRAFT')) throw new ConflictException('Only an unstarted draft contest can change settings. Published rules and selections are frozen.');
      if (dto.reason.trim().length < 8) throw new BadRequestException('Provide an audit reason of at least eight characters.');
      const name = dto.name?.trim(); if (name !== undefined && name.length < 3) throw new BadRequestException('Use a contest name of at least three characters.');
      const before = { name: contest.name, budget: contest.budget, squadSize: contest.squadSize, freeTransfers: contest.freeTransfers, transferPenalty: contest.transferPenalty, rules: contest.rules };
      const currentRules = resolveFantasyRules(contest.rules);
      if (dto.enforcePositions === true && contest.tournament.mode === 'SOLO') {
        throw new BadRequestException('Formation positions are only available for Duo and Team contests.');
      }
      const nextRules = {
        ...currentRules,
        ...(dto.transferCadence ? { transferCadence: dto.transferCadence } : {}),
        ...(dto.allowAdminParticipation !== undefined ? { allowAdminParticipation: dto.allowAdminParticipation } : {}),
        ...(dto.allowLateJoin !== undefined ? { allowLateJoin: dto.allowLateJoin } : {}),
        ...(dto.allowPreFixtureRounds !== undefined ? { allowPreFixtureRounds: dto.allowPreFixtureRounds } : {}),
        ...(dto.autoCreateRounds !== undefined ? { autoCreateRounds: dto.autoCreateRounds } : {}),
        ...(dto.selectionMode !== undefined ? { selectionMode: dto.selectionMode } : {}),
        ...(dto.enforcePositions !== undefined ? { enforcePositions: contest.tournament.mode === 'SOLO' ? false : dto.enforcePositions } : {}),
        ...(dto.maxPlayersPerClub !== undefined ? { maxPlayersPerClub: dto.maxPlayersPerClub } : {}),
      };
      const rulesChanged = Boolean(dto.transferCadence || dto.allowAdminParticipation !== undefined || dto.allowLateJoin !== undefined || dto.allowPreFixtureRounds !== undefined || dto.autoCreateRounds !== undefined || dto.selectionMode !== undefined || dto.enforcePositions !== undefined || dto.maxPlayersPerClub !== undefined);
      const after = { name: name ?? contest.name, budget: dto.budget ?? contest.budget, squadSize: dto.squadSize ?? contest.squadSize,
        freeTransfers: dto.freeTransfers ?? contest.freeTransfers, transferPenalty: dto.transferPenalty ?? contest.transferPenalty,
        ...(rulesChanged ? { rules: json(nextRules) } : {}) };
      await tx.fantasyContest.update({ where: { id }, data: after });
      await this.log(tx, contest, 'CONTEST_UPDATED', userId, { before, after, reason: dto.reason.trim() });
      return ok({ contestId: id });
    });
  }
  async deleteContest(userId: string, id: string, dto: DeleteFantasyDto) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest, now) => {
      this.confirmRemoval(contest, contest.name, dto);
      const blocked = this.deleteBlockedReason(contest, now); if (blocked) throw new ConflictException(blocked);
      await this.log(tx, contest, 'CONTEST_DELETED', userId, { name: contest.name, previousStatus: contest.status, rounds: contest.rounds.length, reason: dto.reason.trim() });
      await tx.fantasyContest.delete({ where: { id } });
      this.invalidateBallonCache();
      return ok({ contestId: id, tournamentId: contest.tournamentId, deleted: true });
    });
  }
  async forceDeleteContest(userId: string, id: string, dto: ForceDeleteFantasyDto) {
    if (!(await this.authorization.isSuperAdmin(userId))) {
      throw new ForbiddenException('Only a super admin can permanently force-delete a Fantasy contest.');
    }
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest) => {
      if (dto.confirmationName.trim() !== contest.name) {
        throw new BadRequestException('Type the exact contest name to confirm permanent deletion.');
      }
      await this.log(tx, contest, 'CONTEST_FORCE_DELETED', userId, {
        name: contest.name, previousStatus: contest.status, entries: contest.entries.length, rounds: contest.rounds.length,
        ...(dto.reason?.trim() ? { reason: dto.reason.trim() } : {}),
      });
      await tx.fantasyContest.delete({ where: { id } });
      this.invalidateBallonCache();
      return ok({ contestId: id, tournamentId: contest.tournamentId, deleted: true });
    });
  }
  async deleteRound(userId: string, id: string, roundId: string, dto: DeleteFantasyDto) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest) => {
      const round = contest.rounds.find(item => item.id === roundId); if (!round) throw new NotFoundException('Fantasy round could not be found.');
      this.confirmRemoval(contest, round.name, dto);
      if (!this.canDeleteRound(contest, round) || await tx.fantasyTransfer.count({ where: { roundId } })) throw new ConflictException('Only unpublished draft rounds without saved selections or scoring history can be deleted.');
      await tx.fantasyRound.delete({ where: { id: roundId } });
      // Close the gap in ascending order, avoiding the unique contest/number key.
      for (const later of contest.rounds.filter(item => item.number > round.number).sort((a, b) => a.number - b.number)) await tx.fantasyRound.update({ where: { id: later.id }, data: { number: later.number - 1 } });
      await this.log(tx, contest, 'ROUND_DELETED', userId, { roundId, name: round.name, previousNumber: round.number, reason: dto.reason.trim() });
      return ok({ roundId });
    });
  }

  async config(userId: string) {
    if (!this.enabled()) return ok({ enabled: false, virtualCurrency: true, rules: FANTASY_RULES, manageableTournaments: [] });
    const scope = await this.scope(userId);
    const select = { id: true, name: true, mode: true, status: true, fantasyContest: { select: { id: true, name: true, status: true } } } as const;
    const [tournaments, past] = await Promise.all([
      this.prisma.tournament.findMany({ where: { AND: [scope, { status: { notIn: ['CANCELLED', 'COMPLETED'] } }] }, select, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.tournament.findMany({ where: { AND: [scope, { status: { in: ['CANCELLED', 'COMPLETED'] }, fantasyContest: { isNot: null } }] }, select, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const combined = [...tournaments, ...past];
    const allowed = await Promise.all(combined.map(tournament => this.authorization.hasTournamentPermission(userId, tournament.id, 'MANAGE_SETTINGS')));
    const manageableTournaments = [];
    const manageableContests = [];
    for (let i = 0; i < combined.length; i += 1) {
      if (!allowed[i]) continue;
      const tournament = combined[i];
      if (!['CANCELLED', 'COMPLETED'].includes(tournament.status)) manageableTournaments.push({ id: tournament.id, name: tournament.name, mode: tournament.mode });
      if (tournament.fantasyContest) manageableContests.push({ ...tournament.fantasyContest, tournamentId: tournament.id, tournamentName: tournament.name });
    }
    return ok({ enabled: true, virtualCurrency: true, rules: FANTASY_RULES, manageableTournaments, manageableContests });
  }
  async contests(userId: string) {
    this.requireEnabled();
    const contests = await this.prisma.fantasyContest.findMany({ where: { tournament: await this.scope(userId) },
      include: { tournament: { include: { league: { select: { name: true } } } }, _count: { select: { entries: true } },
        entries: { where: { managerUserId: userId }, select: { id: true } },
        rounds: { where: { status: { not: 'DRAFT' } }, orderBy: { number: 'asc' }, include: { fixtures: { select: { fixtureId: true } } } } },
      orderBy: { createdAt: 'desc' }, take: 100 });
    const draftAllowed = await Promise.all(contests.map(contest =>
      contest.status !== 'DRAFT' ? Promise.resolve(true) : this.authorization.hasTournamentPermission(userId, contest.tournamentId, 'MANAGE_SETTINGS')));
    const visible: FantasyContestCard[] = [];
    for (let i = 0; i < contests.length; i += 1) {
      if (!draftAllowed[i]) continue;
      const contest = contests[i];
      const round = contest.rounds.find(item => item.status === 'OPEN' || item.status === 'LOCKED') ?? contest.rounds[contest.rounds.length - 1];
      const contestRules = resolveFantasyRules(contest.rules);
      visible.push({ id: contest.id, tournamentId: contest.tournamentId, name: contest.name, status: contest.status, mode: contest.tournament.mode,
        tournamentName: contest.tournament.name, tournamentLogoUrl: contest.tournament.logoUrl, leagueName: contest.tournament.league.name,
        budget: contest.budget, squadSize: contest.squadSize, managerCount: contest._count.entries, joined: contest.entries.length > 0,
        transferCadence: contestRules.transferCadence, selectionMode: contestRules.selectionMode,
        autoCreateRounds: contestRules.autoCreateRounds,
        currentRound: round ? { id: round.id, number: round.number, name: round.name, deadlineAt: round.deadlineAt.toISOString(),
          status: round.status, squadSize: round.squadSize, fixtureIds: round.fixtures.map(item => item.fixtureId), fixtureCount: round.fixtures.length,
          revision: round.revision, lastScoredAt: round.lastScoredAt?.toISOString() ?? null, lockedAt: round.lockedAt?.toISOString() ?? null } : null });
    }
    return ok({ contests: visible });
  }
  async me(userId: string) {
    this.requireEnabled();
    const entries = await this.prisma.fantasyEntry.findMany({ where: { managerUserId: userId, contest: { tournament: await this.scope(userId) } },
      include: { contest: { include: { tournament: { select: { name: true } } } }, squads: { select: { points: true } }, transfers: { orderBy: { createdAt: 'desc' }, take: 50 } }, orderBy: { createdAt: 'desc' }, take: 100 });
    return ok({ entries: entries.map(entry => ({ entryId: entry.id, contestId: entry.contestId, contestName: entry.contest.name,
      tournamentName: entry.contest.tournament.name, name: entry.name, points: entry.squads.reduce((total, squad) => total + squad.points, 0) / 100, status: entry.contest.status })),
    transfers: entries.flatMap(entry => entry.transfers.map(transfer => ({ id: transfer.id, contestId: entry.contestId, roundId: transfer.roundId,
      outgoingAssetIds: transfer.outgoingAssetIds, incomingAssetIds: transfer.incomingAssetIds, penalty: transfer.penaltyPoints / 100, createdAt: transfer.createdAt.toISOString() }))) });
  }
  async detail(userId: string, id: string) {
    const access = await this.access(userId, id);
    const canManage = await this.authorization.hasTournamentPermission(userId, access.tournamentId, 'MANAGE_SETTINGS');
    await this.reconcileForRead(id);
    let contest = await this.load(this.prisma, id);
    if (!['COMPLETED', 'CANCELLED'].includes(contest.status)) {
      const approvedCount = await this.prisma.tournamentRegistration.count({ where: { tournamentId: contest.tournamentId, status: 'APPROVED', members: { some: {} } } });
      if (approvedCount > contest.assets.length) {
        await this.initializeAssets(this.prisma, contest);
        contest = await this.load(this.prisma, id);
      }
    }
    if (contest.status === 'DRAFT' && !canManage) throw new NotFoundException('Fantasy contest is not open yet.');
    const entry = contest.entries.find(item => item.managerUserId === userId);
    const contestRules = resolveFantasyRules(contest.rules);
    const editableCandidate = contest.status === 'OPEN' && this.tournamentPlayable(contest)
      ? contest.rounds.find(round => round.status === 'OPEN' && round.deadlineAt.getTime() > Date.now())
      : undefined;
    let startedBlocked = false;
    if (editableCandidate) {
      const started = await this.hasStartedFixtureInRound(this.prisma, editableCandidate, new Date());
      if (started && !(await this.hasActiveDeadlineExtension(this.prisma, contest.id, editableCandidate))) {
        startedBlocked = true;
      }
    }
    const editable = startedBlocked ? undefined : editableCandidate;
    const marketRound = editable ?? editableCandidate ?? [...contest.rounds].reverse().find(round => round.status !== 'DRAFT');
    let joinBlockedReason: string | null = null;
    if (contestRules.allowAdminParticipation !== true && await this.adminParticipant(userId, contest.tournamentId)) joinBlockedReason = 'Result and contest administrators cannot enter a contest they administer.';
    else if (startedBlocked) joinBlockedReason = 'A fixture in this round has already started or received a result. Selections are paused until the organiser extends the deadline in Admin centre.';
    else if (contest.status !== 'OPEN' || !editable) joinBlockedReason = !this.tournamentPlayable(contest)
      ? 'This tournament has not started yet. Squad selections open once the tournament starts and Round 1 opens.'
      : 'Squad selections are currently closed.';
    else if (contestRules.allowLateJoin !== true && !entry && contest.rounds.some(round => ['LOCKED', 'FINALIZED'].includes(round.status))) joinBlockedReason = 'This contest has already started.';
    const canonicalRoles = this.canonicalPlayerPositions(contest);
    const market = contestRules.selectionMode === 'PLAYERS'
      ? contest.assets.flatMap(asset => {
          const value = marketRound?.valuations.find(item => item.assetId === asset.id);
          const previousRound = [...contest.rounds].reverse().find(round => round.number < (marketRound?.number ?? 1) && round.valuations.some(item => item.assetId === asset.id));
          const snapshots = playerSnapshotsFrom(value?.stats ?? asset.stats);
          const prevSnapshots = playerSnapshotsFrom(previousRound?.valuations.find(item => item.assetId === asset.id)?.stats);
          const rosterSize = asset.registration.members.length;
          const validDraftRoster = contest.tournament.mode === 'SOLO' ? rosterSize === 1 : contest.tournament.mode === 'DUO' ? rosterSize === 2 : rosterSize === contest.tournament.teamSize;
          const roundSquads = contest.entries.flatMap(item => item.squads.filter(squad => squad.roundId === marketRound?.id));
          const firstFixture = marketRound?.fixtures.find(item => item.homeRegistrationId === asset.registrationId || item.awayRegistrationId === asset.registrationId);
          const opponentId = firstFixture?.homeRegistrationId === asset.registrationId ? firstFixture.awayRegistrationId : firstFixture?.homeRegistrationId;
          const upcomingOpponent = contest.assets.find(item => item.registrationId === opponentId)?.name ?? null;
          const posMap = assignClubPositions(asset.registration.members.map(m => {
            const sn = snapshots.find(item => item.userId === m.userId);
            const fallback = valuePlayer([]);
            return { userId: m.userId, price: sn?.price ?? fallback.price, stats: (sn?.stats ?? fallback.stats) as ReturnType<typeof valueAsset>['stats'] };
          }), contestRules.playerPositions);
          return asset.registration.members.map(member => {
            const snap = snapshots.find(item => item.userId === member.userId);
            const prevSnap = prevSnapshots.find(item => item.userId === member.userId);
            const stats = record(snap?.stats ?? {});
            const self = member.userId === userId;
            const rosterChanged = Boolean(value && !value.memberIds.includes(member.userId));
            const available = marketRound
              ? Boolean(value?.available && (snap ? snap.available : true)) && asset.registration.status === 'APPROVED' && !rosterChanged
              : asset.registration.status === 'APPROVED' && validDraftRoster;
            const picked = roundSquads.filter(squad => picksFrom(squad.picks).some(pick => pick.assetId === member.userId)).length;
            const position: FantasyPosition | undefined = contestRules.enforcePositions === true
              ? (contestRules.playerPositions?.[member.userId] ?? canonicalRoles[member.userId] ?? snap?.position ?? posMap.get(member.userId) ?? 'MID')
              : undefined;
            return {
              id: member.userId, registrationId: asset.registrationId, name: nameOf(member.user),
              imageUrl: member.user.player?.profileImageUrl ?? null,
              ...(position ? { position } : {}),
              clubName: asset.name, clubLogoUrl: asset.registration.entryLogoUrl ?? null,
              memberNames: [asset.name], price: snap?.price ?? asset.currentPrice,
              previousPrice: prevSnap?.price ?? null, rating: snap?.rating ?? asset.rating,
              provisional: snap?.provisional ?? Number(stats.matches ?? 0) < 5, available, selectable: available && !self,
              unavailableReason: self ? 'You cannot select yourself.' : rosterChanged ? 'Roster changed after this round opened.' : available ? null : marketRound ? 'Not eligible for the selected round.' : 'Roster incomplete or not approved.',
              form: typeof stats.form === 'string' ? stats.form : '', matches: Number(stats.matches ?? 0),
              winRate: typeof stats.winRate === 'number' ? stats.winRate : null,
              goalsPerMatch: typeof stats.goalsPerMatch === 'number' ? stats.goalsPerMatch : null,
              concededPerMatch: typeof stats.concededPerMatch === 'number' ? stats.concededPerMatch : null,
              cleanSheetRate: typeof stats.cleanSheetRate === 'number' ? stats.cleanSheetRate : null,
              selectionPercentage: marketRound?.lockedAt ? (roundSquads.length ? Math.round(picked * 100 / roundSquads.length) : 0) : null,
              points: marketRound ? this.assetPoints(contest, marketRound, member.userId) : 0, upcomingOpponent,
            };
          });
        })
      : contest.assets.map(asset => {
          const value = marketRound?.valuations.find(item => item.assetId === asset.id);
          const previous = [...contest.rounds].reverse().find(round => round.number < (marketRound?.number ?? 1) && round.valuations.some(item => item.assetId === asset.id));
          const stats = record(value?.stats ?? asset.stats);
          const self = [...asset.initialMemberIds, ...(value?.memberIds ?? []), ...asset.registration.members.map(member => member.userId)].includes(userId);
          const rosterChanged = Boolean(value && [...value.memberIds].sort().join(',') !== asset.registration.members.map(member => member.userId).sort().join(','));
          const rosterSize = asset.registration.members.length;
          const validDraftRoster = contest.tournament.mode === 'SOLO' ? rosterSize === 1 : contest.tournament.mode === 'DUO' ? rosterSize === 2 : rosterSize === contest.tournament.teamSize;
          const available = marketRound ? Boolean(value?.available) && asset.registration.status === 'APPROVED' && !rosterChanged : asset.registration.status === 'APPROVED' && validDraftRoster;
          const roundSquads = contest.entries.flatMap(item => item.squads.filter(squad => squad.roundId === marketRound?.id));
          const picked = roundSquads.filter(squad => picksFrom(squad.picks).some(pick => pick.assetId === asset.id)).length;
          const firstFixture = marketRound?.fixtures.find(item => item.homeRegistrationId === asset.registrationId || item.awayRegistrationId === asset.registrationId);
          const opponentId = firstFixture?.homeRegistrationId === asset.registrationId ? firstFixture.awayRegistrationId : firstFixture?.homeRegistrationId;
          return { id: asset.id, registrationId: asset.registrationId, name: asset.name,
            imageUrl: asset.registration.entryLogoUrl ?? (asset.registration.members.length === 1 ? asset.registration.members[0].user.player?.profileImageUrl ?? null : null),
            clubName: asset.name, clubLogoUrl: asset.registration.entryLogoUrl ?? null,
            memberNames: asset.registration.members.map(member => nameOf(member.user)), price: value?.price ?? asset.currentPrice,
            previousPrice: previous?.valuations.find(item => item.assetId === asset.id)?.price ?? null, rating: value?.rating ?? asset.rating,
            provisional: Number(stats.matches ?? 0) < 5, available, selectable: available && !self,
            unavailableReason: self ? 'You cannot select your own registration.' : rosterChanged ? 'Roster changed after this round opened.' : available ? null : marketRound ? 'Not eligible for the selected round.' : 'Roster incomplete or not approved.',
            form: typeof stats.form === 'string' ? stats.form : '', matches: Number(stats.matches ?? 0), winRate: typeof stats.winRate === 'number' ? stats.winRate : null,
            goalsPerMatch: typeof stats.goalsPerMatch === 'number' ? stats.goalsPerMatch : null,
            concededPerMatch: typeof stats.concededPerMatch === 'number' ? stats.concededPerMatch : null,
            cleanSheetRate: typeof stats.cleanSheetRate === 'number' ? stats.cleanSheetRate : null,
            // Opponent selections stay private before lock, preventing popularity leaks.
            selectionPercentage: marketRound?.lockedAt ? (roundSquads.length ? Math.round(picked * 100 / roundSquads.length) : 0) : null,
            points: marketRound ? this.assetPoints(contest, marketRound, asset.id) : 0,
            upcomingOpponent: contest.assets.find(item => item.registrationId === opponentId)?.name ?? null };
        });
    const availableMarketIds = new Set(market.filter(item => item.available).map(item => item.id));
    const windowTargetRound = editable ?? editableCandidate ?? marketRound;
    const priorForWindow = windowTargetRound ? this.latestPriorSquad(entry, contest.rounds, windowTargetRound.number) : undefined;
    const currentEditablePicks = windowTargetRound ? picksFrom(entry?.squads.find(sq => sq.roundId === windowTargetRound.id)?.picks ?? priorForWindow?.picks) : [];
    // Treat picks completely absent from the current market (e.g. departed/replaced players) as unavailable too.
    const unavailableCurrentPicks = new Set(currentEditablePicks.map(p => p.assetId).filter(assetId => !availableMarketIds.has(assetId)));
    const transferWindow = this.transferWindowOf(contest, windowTargetRound, entry, unavailableCurrentPicks, new Date());
    const rules = resolveFantasyRules(contest.rules);
    const activeSquadSize = marketRound?.squadSize ?? contest.squadSize;
    const rawFormation = rules.selectionMode === 'PLAYERS' && rules.enforcePositions === true ? squadFormation(activeSquadSize) : null;
    const feasibleMarket = market.filter(item => item.available && item.selectable);
    const configuredClubCap = rules.selectionMode === 'PLAYERS' ? (rules.maxPlayersPerClub ?? 2) : 0;
    const jointCost = rawFormation && configuredClubCap > 0
      ? minConstrainedSquadCost(feasibleMarket, activeSquadSize, rawFormation, configuredClubCap)
      : null;
    const jointBothOk = jointCost !== null;
    const formation = rawFormation && (jointBothOk || minFormationCost(feasibleMarket, activeSquadSize, rawFormation) !== null) ? rawFormation : null;
    const maxPlayersPerClub = configuredClubCap > 0 && (
      jointBothOk ||
      (!formation && minClubCapCost(feasibleMarket, activeSquadSize, configuredClubCap) !== null)
    ) ? configuredClubCap : null;
    const data: FantasyContestDetail = { contest: this.card(contest, userId), rules,
      freeTransfers: contest.freeTransfers, transferPenalty: contest.transferPenalty,
      rounds: contest.rounds.filter(round => canManage || round.status !== 'DRAFT').map(round => this.roundView(round)), market,
      editableRoundId: editable?.id ?? null, myEntry: entry ? { id: entry.id, name: entry.name,
        totalPoints: entry.squads.reduce((sum, squad) => sum + squad.points, 0) / 100,
        squads: entry.squads.map(squad => this.squadView(squad, entry.name, contest)) } : null,
      permissions: { canManage, canJoin: !joinBlockedReason, joinBlockedReason }, transferWindow, formation, maxPlayersPerClub,
      ...(canManage ? { management: this.management(contest, new Date()) } : {}), fixtures: await this.fixtures(contest, canManage),
      scoringNotice: 'Points update after official verification. Pending and disputed results score zero. Points are averaged across frozen round fixtures; cancelled fixtures remove both sides’ opportunity. Duo individual contributions are averaged and the aggregate outcome counted once. Team and legacy Duo use verified registration scores; individual Team goals, forfeits and League Wars are not supported. Captain doubles points; vice-captain takes over when the captain has no eligible appearance. Price and roster snapshots freeze when a round opens. Manager eligibility is checked when a squad carries forward and when the round actually locks. Result administrators are excluded at those checks. Eligibility then stays frozen for that locked round; later role changes apply to future rounds. Disputes and reversals reopen finalized rounds for organizer review; selections stay locked.' +
        (entry?.squads.some(squad => !squad.lockedAt && contest.rounds.some(round => round.id === squad.roundId && ['LOCKED', 'FINALIZED'].includes(round.status)))
          ? ' One of your closed-round squads was excluded at lock and earns no points. Its saved picks remain visible as history.' : '') };
    return ok(data);
  }
  private async fixtures(contest: Contest, canManage: boolean) {
    const publishedFixtureIds = contest.rounds.filter(round => round.status !== 'DRAFT').flatMap(round => round.fixtures.map(item => item.fixtureId));
    const fixtures = await this.prisma.fixture.findMany({ where: { tournamentId: contest.tournamentId,
      ...(canManage ? {} : { id: { in: publishedFixtureIds } }) }, orderBy: { sequence: 'asc' }, take: 2000 });
    return fixtures.map(fixture => ({ id: fixture.id, name: `${contest.assets.find(asset => asset.registrationId === fixture.homeRegistrationId)?.name ?? 'TBD'} vs ${contest.assets.find(asset => asset.registrationId === fixture.awayRegistrationId)?.name ?? 'TBD'}`,
      roundName: fixture.roundName, roundNumber: fixture.roundNumber, scheduledAt: fixture.scheduledAt?.toISOString() ?? null, status: fixture.status,
      homeRegistrationId: fixture.homeRegistrationId, awayRegistrationId: fixture.awayRegistrationId,
      assigned: contest.rounds.some(round => round.fixtures.some(item => item.fixtureId === fixture.id)),
      published: Boolean(fixture.publishedAt) }));
  }

  async leaderboard(userId: string, id: string, roundId?: string) {
    await this.access(userId, id); await this.reconcileForRead(id);
    const contest = await this.load(this.prisma, id);
    if (contest.status === 'DRAFT') throw new NotFoundException('Fantasy contest is not open yet.');
    const round = roundId ? contest.rounds.find(item => item.id === roundId && item.status !== 'DRAFT') : undefined;
    if (roundId && !round) throw new NotFoundException('Fantasy round could not be found.');
    const rows = contest.entries.flatMap(entry => {
      const squads = entry.squads.filter(squad => {
        if (round && squad.roundId !== round.id) return false;
        const sqRound = contest.rounds.find(r => r.id === squad.roundId);
        return Boolean(squad.lockedAt || sqRound?.status === 'OPEN');
      });
      if (!squads.length) return [];
      return [{ rank: 0, entryId: entry.id, managerName: nameOf(entry.manager), managerImageUrl: entry.manager.player?.profileImageUrl ?? null, squadName: entry.name,
        points: squads.reduce((sum, squad) => sum + squad.points, 0) / 100,
        transferPenalty: squads.reduce((sum, squad) => sum + squad.transferPenaltyPoints, 0) / 100, isMe: entry.managerUserId === userId }];
    }).sort((a, b) => b.points - a.points || a.entryId.localeCompare(b.entryId));
    rows.forEach((row, index) => { row.rank = index && row.points === rows[index - 1].points ? rows[index - 1].rank : index + 1; });
    const scored = contest.rounds.filter(item => item.lastScoredAt);
    const data: FantasyLeaderboard = { roundId: round?.id ?? null,
      updatedAt: scored.sort((a, b) => b.lastScoredAt!.getTime() - a.lastScoredAt!.getTime())[0]?.lastScoredAt?.toISOString() ?? null,
      revision: round?.revision ?? contest.rounds.reduce((sum, item) => sum + item.revision, 0), rows: rows.slice(0, 200) };
    return ok(data);
  }

  async entrySquad(userId: string, id: string, entryId: string, roundId?: string) {
    await this.access(userId, id); await this.reconcileForRead(id);
    const contest = await this.load(this.prisma, id);
    if (contest.status === 'DRAFT') throw new NotFoundException('Fantasy contest is not open yet.');
    const entry = contest.entries.find(item => item.id === entryId);
    if (!entry) throw new NotFoundException('Fantasy manager entry could not be found.');
    const publishedRounds = contest.rounds.filter(item => item.status !== 'DRAFT');
    if (!publishedRounds.length) throw new NotFoundException('No published Fantasy rounds yet.');
    const requestedRound = roundId ? publishedRounds.find(item => item.id === roundId) : undefined;
    if (roundId && !requestedRound) throw new NotFoundException('Fantasy round could not be found.');
    const isMe = entry.managerUserId === userId;
    const defaultRound = [...publishedRounds].reverse().find(r =>
      ['LOCKED', 'FINALIZED'].includes(r.status) && entry.squads.some(sq => sq.roundId === r.id && Boolean(sq.lockedAt)))
      ?? [...publishedRounds].reverse().find(r => ['LOCKED', 'FINALIZED'].includes(r.status))
      ?? publishedRounds[publishedRounds.length - 1];
    const round = requestedRound ?? defaultRound;
    const rules = resolveFantasyRules(contest.rules);
    const selectionMode = rules.selectionMode ?? 'REGISTRATIONS';
    const formation = selectionMode === 'PLAYERS' && rules.enforcePositions === true ? squadFormation(round.squadSize) : null;
    const hiddenUntilLock = !isMe && round.status === 'OPEN';
    const totalPoints = entry.squads
      .filter(sq => {
        const sqRound = contest.rounds.find(r => r.id === sq.roundId);
        return Boolean(sq.lockedAt || (isMe && sqRound?.status === 'OPEN'));
      })
      .reduce((sum, sq) => sum + sq.points, 0) / 100;
    const roundsSummary = publishedRounds.map(r => ({
      id: r.id, number: r.number, name: r.name, status: r.status,
      hasSquad: entry.squads.some(sq => sq.roundId === r.id && (Boolean(sq.lockedAt) || (isMe && r.status === 'OPEN'))),
    }));
    const rawSquad = hiddenUntilLock
      ? undefined
      : entry.squads.find(sq => sq.roundId === round.id && (Boolean(sq.lockedAt) || isMe));
    let squadPayload: FantasyEntrySquadView['squad'] = null;
    if (rawSquad) {
      const breakdown = (rawSquad.breakdown as unknown as FantasySquadView['breakdown']) ?? [];
      const breakdownPoints = new Map(breakdown.map(line => [line.assetId, line.points]));
      const pickTotalPoints = new Map<string, number>();
      for (const sq of entry.squads) {
        const sqRound = contest.rounds.find(r => r.id === sq.roundId);
        if (!sqRound || sqRound.status === 'DRAFT' || (!sq.lockedAt && !isMe)) continue;
        const sqBreakdown = (sq.breakdown as unknown as FantasySquadView['breakdown']) ?? [];
        for (const line of sqBreakdown) {
          pickTotalPoints.set(line.assetId, (pickTotalPoints.get(line.assetId) ?? 0) + line.points);
        }
      }
      const rawPicks = picksFrom(rawSquad.picks);
      const picks: FantasyEntrySquadPick[] = rawPicks.map(pick => {
        const totalForPick = Math.round((pickTotalPoints.get(pick.assetId) ?? breakdownPoints.get(pick.assetId) ?? 0) * 100) / 100;
        if (selectionMode === 'PLAYERS') {
          const asset = contest.assets.find(a => a.registration.members.some(m => m.userId === pick.assetId))
            ?? contest.assets.find(a => a.initialMemberIds.includes(pick.assetId) || round.valuations.some(v => v.assetId === a.id && v.memberIds.includes(pick.assetId)));
          const member = asset?.registration.members.find(m => m.userId === pick.assetId);
          const valuation = asset ? round.valuations.find(v => v.assetId === asset.id) : undefined;
          const snapshots = playerSnapshotsFrom(valuation?.stats ?? asset?.stats);
          const snap = snapshots.find(s => s.userId === pick.assetId);
          const posMap = asset ? assignClubPositions(asset.registration.members.map(m => {
            const sn = snapshots.find(item => item.userId === m.userId);
            const fallback = valuePlayer([]);
            return { userId: m.userId, price: sn?.price ?? fallback.price, stats: (sn?.stats ?? fallback.stats) as ReturnType<typeof valueAsset>['stats'] };
          }), rules.playerPositions) : null;
          const canonicalRoles = this.canonicalPlayerPositions(contest);
          const position: FantasyPosition | undefined = rules.enforcePositions === true
            ? (rules.playerPositions?.[pick.assetId] ?? canonicalRoles[pick.assetId] ?? snap?.position ?? posMap?.get(pick.assetId) ?? 'MID')
            : undefined;
          return {
            assetId: pick.assetId, name: pick.name, price: pick.price, ...(position ? { position } : {}),
            imageUrl: member?.user.player?.profileImageUrl ?? null,
            clubName: asset?.name ?? null,
            clubLogoUrl: asset?.registration.entryLogoUrl ?? null,
            points: breakdownPoints.get(pick.assetId) ?? 0,
            totalPoints: totalForPick,
          };
        }
        const asset = contest.assets.find(a => a.id === pick.assetId);
        return {
          assetId: pick.assetId, name: pick.name, price: pick.price,
          imageUrl: asset?.registration.entryLogoUrl ?? (asset?.registration.members.length === 1 ? asset.registration.members[0].user.player?.profileImageUrl ?? null : null),
          clubName: asset?.name ?? null,
          clubLogoUrl: asset?.registration.entryLogoUrl ?? null,
          points: breakdownPoints.get(pick.assetId) ?? 0,
          totalPoints: totalForPick,
        };
      });
      squadPayload = {
        id: rawSquad.id, roundId: rawSquad.roundId, name: entry.name,
        assetIds: rawPicks.map(p => p.assetId), captainAssetId: rawSquad.captainAssetId,
        viceCaptainAssetId: rawSquad.viceCaptainAssetId, picks, budgetUsed: rawSquad.budgetUsed,
        transferPenalty: rawSquad.transferPenaltyPoints / 100, points: rawSquad.points / 100, breakdown,
      };
    }
    const data: FantasyEntrySquadView = {
      contestId: contest.id, entryId: entry.id, managerName: nameOf(entry.manager),
      managerImageUrl: entry.manager.player?.profileImageUrl ?? null,
      squadName: entry.name, totalPoints, roundId: round.id, roundName: round.name, roundStatus: round.status,
      hiddenUntilLock, selectionMode, formation, rounds: roundsSummary, squad: squadPayload,
    };
    return ok(data);
  }

  private scoringData(contest: Contest, round: Round) {
    const canonical = canonicalFantasyFixtures(round.fixtures.map(item => item.fixture), contest.tournament.competitionFormat, contest.tournament.legType)
      .filter(fixture => { const snapshot = round.fixtures.find(item => item.fixtureId === fixture.id)!;
        return fixture.homeRegistrationId === snapshot.homeRegistrationId && fixture.awayRegistrationId === snapshot.awayRegistrationId; });
    const canonicalIds = new Set(canonical.map(fixture => fixture.id));
    const live: LiveScoringFixture[] = ['DUO', 'TEAM'].includes(contest.tournament.mode)
      ? round.fixtures.flatMap(item => {
          const fx = item.fixture;
          if (canonicalIds.has(fx.id) || fx.match?.confirmedResultSubmissionId) return [];
          if (!['LIVE', 'SCHEDULED'].includes(fx.status) || !['LIVE', 'SCHEDULED'].includes(fx.match?.status ?? '')) return [];
          if (fx.homeRegistrationId !== item.homeRegistrationId || fx.awayRegistrationId !== item.awayRegistrationId) return [];
          if (fx.match!.disputes.some(dispute => dispute.status === 'OPEN')) return [];
          try {
            const progress = readDuoProgress(fx.match!.duoGameProgress);
            if (!progress.games.length) return [];
            return [{ id: fx.id, status: fx.status, homeRegistrationId: item.homeRegistrationId, awayRegistrationId: item.awayRegistrationId, games: progress.games }];
          } catch { return []; }
        })
      : [];
    const opportunities = round.fixtures.map(item => ({ ...item.fixture,
      homeRegistrationId: item.homeRegistrationId, awayRegistrationId: item.awayRegistrationId }));
    const assets: AssetRound[] = resolveFantasyRules(contest.rules).selectionMode === 'PLAYERS'
      ? contest.assets.flatMap(asset => {
          const val = round.valuations.find(item => item.assetId === asset.id);
          const roster = [...new Set([...(val?.memberIds ?? []), ...asset.registration.members.map(m => m.userId)])];
          return roster.map(playerId => {
            const member = asset.registration.members.find(m => m.userId === playerId);
            return { id: playerId, registrationId: asset.registrationId,
              name: member ? nameOf(member.user) : asset.name, memberIds: roster, playerUserId: playerId };
          });
        })
      : contest.assets.map(asset => ({ id: asset.id, registrationId: asset.registrationId, name: asset.name,
          memberIds: round.valuations.find(item => item.assetId === asset.id)?.memberIds ?? [] }));
    return { canonical, live, opportunities, assets };
  }
  private assetPoints(contest: Contest, round: Round, id: string) {
    const scoring = this.scoringData(contest, round); const asset = scoring.assets.find(item => item.id === id);
    if (!asset) return 0;
    const count = scoring.opportunities.filter(fixture => fixture.status !== 'CANCELLED' && (fixture.homeRegistrationId === asset.registrationId || fixture.awayRegistrationId === asset.registrationId)).length;
    if (!count) return 0;
    const resolvedRules = resolveFantasyRules(contest.rules);
    const verifiedTotal = scoring.canonical.reduce((total, fixture) => total + (fixtureAssetPoints(fixture, asset, contest.tournament.mode, resolvedRules)?.points ?? 0), 0);
    const liveTotal = scoring.live.reduce((total, fixture) => total + (liveFixtureAssetPoints(fixture, asset, contest.tournament.mode, resolvedRules)?.points ?? 0), 0);
    return Math.round((verifiedTotal + liveTotal) * 100 / count) / 100;
  }

  /** Best-effort caller runs this after official result/dispute transaction commits.
   * Detail and leaderboard reads also reconcile, recovering any missed hook. */
  async resultsChanged(tournamentId: string) {
    if (!this.enabled()) return;
    const contest = await this.prisma.fantasyContest.findUnique({ where: { tournamentId }, select: { id: true } });
    if (contest) await this.reconcile(contest.id);
  }
  private async autoAttachPreFixtureRound(tx: Prisma.TransactionClient, contest: Contest, round: Round) {
    if (round.status !== 'LOCKED' || round.fixtures.length) return;
    const rules = resolveFantasyRules(contest.rules);
    if (rules.allowPreFixtureRounds !== true || rules.autoCreateRounds !== 'PER_MATCHDAY') return;
    const fixtureDelegate = (tx as unknown as { fixture?: { findMany?: typeof tx.fixture.findMany } }).fixture;
    const joinDelegate = (tx as unknown as { fantasyRoundFixture?: { createMany?: typeof tx.fantasyRoundFixture.createMany } }).fantasyRoundFixture;
    if (typeof fixtureDelegate?.findMany !== 'function' || typeof joinDelegate?.createMany !== 'function') return;
    const occupied = new Set(contest.rounds.flatMap(item => item.fixtures.map(f => f.fixtureId)));
    const candidates = await fixtureDelegate.findMany({
      where: {
        tournamentId: contest.tournamentId,
        publishedAt: { not: null },
        status: { not: 'CANCELLED' },
        homeRegistrationId: { not: null },
        awayRegistrationId: { not: null },
      },
      include: fixtureInclude,
      orderBy: [{ roundNumber: 'asc' }, { sequence: 'asc' }],
      take: 500,
    });
    const unassigned = candidates.filter(f => !occupied.has(f.id) && f.homeRegistrationId && f.awayRegistrationId && f.homeRegistrationId !== f.awayRegistrationId);
    if (!unassigned.length) return;
    const firstRoundNum = unassigned[0].roundNumber ?? null;
    const batch = firstRoundNum === null ? unassigned : unassigned.filter(f => f.roundNumber === firstRoundNum);
    const seenPairs = new Set<string>();
    const uniqueBatch = batch.filter(f => {
      const key = fixturePairKey(f, contest.tournament.competitionFormat, contest.tournament.legType);
      if (seenPairs.has(key)) return false;
      seenPairs.add(key);
      return true;
    });
    const playStarted = uniqueBatch.some(f => ['LIVE', 'COMPLETED'].includes(f.status) ||
      ['LIVE', 'COMPLETED'].includes(f.match?.status ?? '') ||
      Boolean(f.match?.confirmedResultSubmissionId) ||
      safeDuoGameCount(f.match?.duoGameProgress) > 0);
    if (!playStarted) return;
    await joinDelegate.createMany({
      data: uniqueBatch.map(f => ({
        contestId: contest.id,
        roundId: round.id,
        fixtureId: f.id,
        homeRegistrationId: f.homeRegistrationId,
        awayRegistrationId: f.awayRegistrationId,
      })),
      skipDuplicates: true,
    });
    round.fixtures.push(...uniqueBatch.map(f => ({
      contestId: contest.id,
      roundId: round.id,
      fixtureId: f.id,
      homeRegistrationId: f.homeRegistrationId,
      awayRegistrationId: f.awayRegistrationId,
      fixture: f,
    } as Round['fixtures'][number])));
    await this.log(tx, contest, 'ROUND_FIXTURES_AUTO_ATTACHED', null, {
      roundId: round.id,
      roundNumber: firstRoundNum,
      attachedCount: uniqueBatch.length,
      fixtureIds: uniqueBatch.map(f => f.id),
    });
  }
  private isFixtureStarted(fixture: Round['fixtures'][number]['fixture']) {
    let hasLiveGames = false;
    try { hasLiveGames = readDuoProgress(fixture.match?.duoGameProgress).games.length > 0; } catch { hasLiveGames = false; }
    return ['LIVE', 'COMPLETED'].includes(fixture.status) ||
      ['LIVE', 'COMPLETED'].includes(fixture.match?.status ?? '') ||
      Boolean(fixture.match?.confirmedResultSubmissionId) ||
      hasLiveGames;
  }
  private latestPriorSquad(
    entry: Contest['entries'][number] | undefined,
    rounds: Contest['rounds'],
    roundNumber: number,
  ): Squad | undefined {
    if (!entry) return undefined;
    const roundNumberById = new Map(rounds.map(item => [item.id, item.number]));
    return entry.squads
      .filter(sq => (roundNumberById.get(sq.roundId) ?? Infinity) < roundNumber)
      .sort((a, b) => (roundNumberById.get(b.roundId) ?? 0) - (roundNumberById.get(a.roundId) ?? 0))[0];
  }
  private async hasStartedFixtureInRound(tx: Prisma.TransactionClient, round: Round, now: Date) {
    if (round.fixtures.some(item => this.isFixtureStarted(item.fixture) || (item.fixture.scheduledAt && item.fixture.scheduledAt <= now))) {
      return true;
    }
    const fixtureIds = round.fixtures.map(item => item.fixtureId);
    if (!fixtureIds.length) return false;
    const countDelegate = (tx as unknown as { resultSubmission?: { count?: typeof tx.resultSubmission.count } }).resultSubmission?.count;
    if (typeof countDelegate !== 'function') return false;
    return await countDelegate({ where: { match: { fixtureId: { in: fixtureIds } } } }) > 0;
  }
  private async hasActiveDeadlineExtension(tx: Prisma.TransactionClient, contestId: string, round: Round) {
    const auditDelegate = (tx as unknown as { auditLog?: { findMany?: typeof tx.auditLog.findMany } }).auditLog;
    if (typeof auditDelegate?.findMany !== 'function') return false;
    const extensionLogs = await auditDelegate.findMany({
      where: { action: 'FANTASY_ROUND_DEADLINE_EXTENDED', targetType: 'FantasyContest', targetId: contestId },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { metadata: true },
    });
    return extensionLogs.some(item => {
      const meta = record(item.metadata);
      return meta.roundId === round.id && typeof meta.deadlineAt === 'string' && new Date(meta.deadlineAt).getTime() === round.deadlineAt.getTime();
    });
  }
  private roundSelectionPool(contest: Contest, round: Round, rules: FantasyRules) {
    if (rules.selectionMode === 'PLAYERS') {
      const canonicalRoles = this.canonicalPlayerPositions(contest);
      return round.valuations.flatMap(value => {
        const asset = contest.assets.find(item => item.id === value.assetId);
        if (!asset) return [];
        const snapshots = playerSnapshotsFrom(value.stats);
        return asset.registration.members.map(member => {
          const snap = snapshots.find(item => item.userId === member.userId);
          return {
            id: member.userId,
            price: snap?.price ?? value.price,
            available: value.available && (snap ? snap.available : true) && asset.registration.status === 'APPROVED' && value.memberIds.includes(member.userId),
            memberIds: [member.userId],
            position: rules.playerPositions?.[member.userId] ?? canonicalRoles[member.userId] ?? snap?.position,
            registrationId: asset.registrationId,
            clubName: asset.name,
          };
        });
      });
    }
    return round.valuations.map(value => ({
      id: value.assetId,
      price: value.price,
      available: value.available,
      memberIds: [...value.memberIds, ...(contest.assets.find(asset => asset.id === value.assetId)?.initialMemberIds ?? [])],
    }));
  }
  private async carryoverRoundSquads(
    tx: Prisma.TransactionClient,
    contest: Contest,
    round: { id: string; number: number; squadSize: number },
    previousRound: Round | undefined,
    selection: Array<{ id: string; price: number; available: boolean; memberIds: string[]; position?: FantasyPosition; registrationId?: string; clubName?: string | null }>,
    _playerSelectionPool: Array<{ id: string; price: number; available: boolean; registrationId: string }>,
    _rules: FantasyRules,
    now: Date,
    actor: string | null,
    lockCarriedSquads = false,
  ) {
    if (!previousRound) return;
    const administrators = await this.administratorManagers(tx, contest);
    const excludedCarryovers: Array<{ entryId: string; managerUserId: string }> = [];
    const createdSquads: Array<{ entryId: string; squad: Squad }> = [];
    for (const entry of contest.entries) {
      if (entry.squads.some(item => item.roundId === round.id)) continue;
      const previousSquad = entry.squads.find(item => item.roundId === previousRound.id);
      if (!previousSquad) continue;
      if (administrators.has(entry.managerUserId)) {
        excludedCarryovers.push({ entryId: entry.id, managerUserId: entry.managerUserId });
        continue;
      }
      const previousPicks = picksFrom(previousSquad.picks);
      // Never evict an unchanged loyal squad due to market price rises, role re-bucketing, or club-cap changes.
      try { validateSelection(previousPicks.map(pick => pick.assetId), previousSquad.captainAssetId, previousSquad.viceCaptainAssetId, round.squadSize, Number.MAX_SAFE_INTEGER, selection, entry.managerUserId); }
      catch { continue; }
      const picks = previousPicks.map(pick => {
        const currentPrice = selection.find(value => value.id === pick.assetId)!.price;
        return { ...pick, price: Math.min(currentPrice, pick.price) };
      });
      const squad = await tx.fantasySquad.create({ data: { entryId: entry.id, roundId: round.id, picks: json(picks), captainAssetId: previousSquad.captainAssetId,
        viceCaptainAssetId: previousSquad.viceCaptainAssetId, budgetUsed: picks.reduce((sum, pick) => sum + pick.price, 0), breakdown: [],
        ...(lockCarriedSquads ? { lockedAt: now } : {}) } });
      createdSquads.push({ entryId: entry.id, squad: squad as unknown as Squad });
    }
    for (const item of createdSquads) {
      const entry = contest.entries.find(e => e.id === item.entryId);
      if (entry && item.squad) entry.squads.push(item.squad);
    }
    if (excludedCarryovers.length) await this.log(tx, contest, 'MANAGERS_EXCLUDED', actor, {
      roundId: round.id, checkpoint: 'CARRYOVER', reason: 'Result administration privileges', entries: excludedCarryovers,
    });
  }
  private async autoAdvancePreFixtureRounds(tx: Prisma.TransactionClient, contest: Contest, now: Date) {
    if (contest.status !== 'OPEN' || !contest.rounds.length) return;
    const rules = resolveFantasyRules(contest.rules);
    const squadCreate = (tx as unknown as { fantasySquad?: { create?: typeof tx.fantasySquad.create } }).fantasySquad?.create;
    if (typeof squadCreate === 'function') {
      // Backfill missing prior-round managers into OPEN/LOCKED rounds only (never mutate FINALIZED history).
      for (const round of contest.rounds) {
        if ((round.status !== 'OPEN' && round.status !== 'LOCKED') || round.number <= 1 || !round.valuations.length) continue;
        const prior = [...contest.rounds].reverse().find(r => r.number < round.number && contest.entries.some(e => e.squads.some(s => s.roundId === r.id)));
        if (!prior) continue;
        const hasMissing = contest.entries.some(e => e.squads.some(s => s.roundId === prior.id) && !e.squads.some(s => s.roundId === round.id));
        if (!hasMissing) continue;
        const selection = this.roundSelectionPool(contest, round, rules);
        await this.carryoverRoundSquads(tx, contest, round, prior, selection, [], rules, round.lockedAt ?? now, null, round.status !== 'OPEN');
        if (round.status === 'LOCKED' || (round.status === 'OPEN' && round.fixtures.length > 0)) {
          await this.recalculate(tx, contest, round, now, null);
        }
      }
    }
    if (rules.autoCreateRounds !== 'PER_MATCHDAY') return;
    const roundCreate = (tx as unknown as { fantasyRound?: { create?: typeof tx.fantasyRound.create } }).fantasyRound?.create;
    const roundUpdate = (tx as unknown as { fantasyRound?: { update?: typeof tx.fantasyRound.update } }).fantasyRound?.update;
    const fixtureFindMany = (tx as unknown as { fixture?: { findMany?: typeof tx.fixture.findMany } }).fixture?.findMany;
    const joinCreateMany = (tx as unknown as { fantasyRoundFixture?: { createMany?: typeof tx.fantasyRoundFixture.createMany } }).fantasyRoundFixture?.createMany;
    const valCreate = (tx as unknown as { fantasyValuation?: { create?: typeof tx.fantasyValuation.create } }).fantasyValuation?.create;
    if (typeof roundCreate !== 'function' || typeof roundUpdate !== 'function' || typeof fixtureFindMany !== 'function' || typeof joinCreateMany !== 'function' || typeof valCreate !== 'function' || typeof squadCreate !== 'function') return;
    const occupied = new Set(contest.rounds.flatMap(item => item.fixtures.map(f => f.fixtureId)));
    const candidates = await tx.fixture.findMany({
      where: {
        tournamentId: contest.tournamentId,
        publishedAt: { not: null },
        status: { not: 'CANCELLED' },
        homeRegistrationId: { not: null },
        awayRegistrationId: { not: null },
      },
      include: fixtureInclude,
      orderBy: [{ roundNumber: 'asc' }, { sequence: 'asc' }],
      take: 1000,
    });
    const unassigned = candidates.filter(f => !occupied.has(f.id) && f.homeRegistrationId && f.awayRegistrationId && f.homeRegistrationId !== f.awayRegistrationId);
    if (!unassigned.length) return;
    const grouped = new Map<number, typeof unassigned>();
    for (const f of unassigned) {
      const key = f.roundNumber ?? 1;
      const list = grouped.get(key) ?? [];
      list.push(f);
      grouped.set(key, list);
    }
    const batches = [...grouped.entries()].sort((a, b) => a[0] - b[0]).map(([roundNumber, batch]) => {
      const seenPairs = new Set<string>();
      const uniqueBatch = batch.filter(f => {
        const key = fixturePairKey(f, contest.tournament.competitionFormat, contest.tournament.legType);
        if (seenPairs.has(key)) return false;
        seenPairs.add(key);
        return true;
      });
      return { roundNumber, uniqueBatch, playStarted: uniqueBatch.some(f => this.isFixtureStarted(f as unknown as Round['fixtures'][number]['fixture'])) };
    });
    const startedBatches = batches.filter(item => item.playStarted);
    const futureBatches = batches.filter(item => !item.playStarted);
    const createAutoRound = async (
      roundNumber: number,
      uniqueBatch: typeof unassigned,
      histories: Map<string, HistoryGame[]>,
      rules: FantasyRules,
      locked: boolean,
    ) => {
      const nextNumber = Math.max(0, ...contest.rounds.map(r => r.number)) + 1;
      const futureSchedule = uniqueBatch.map(f => f.scheduledAt).filter((d): d is Date => Boolean(d && d > now)).sort((a, b) => a.getTime() - b.getTime())[0];
      const deadlineAt = locked ? now : (futureSchedule ?? new Date(now.getTime() + 7 * 86_400_000));
      const baseName = uniqueBatch[0].roundName?.trim() || `Matchday ${roundNumber}`;
      const existingNames = new Set(contest.rounds.map(r => r.name));
      const name = existingNames.has(baseName) ? `Matchweek ${nextNumber}` : baseName;
      const created = await tx.fantasyRound.create({
        data: {
          contestId: contest.id,
          number: nextNumber,
          name,
          deadlineAt,
          squadSize: contest.squadSize,
          status: locked ? 'LOCKED' : 'OPEN',
          openedAt: now,
          ...(locked ? { lockedAt: now } : {}),
        },
      });
      const values: Round['valuations'] = [];
      const playerSelectionPool: Array<{ id: string; price: number; rating: number; available: boolean; memberIds: string[]; position?: FantasyPosition; registrationId: string; clubName: string }> = [];
      for (const asset of contest.assets) {
        const memberIds = asset.registration.members.map(member => member.userId);
        const validRoster = contest.tournament.mode === 'SOLO' ? memberIds.length === 1 : contest.tournament.mode === 'DUO' ? memberIds.length === 2 : memberIds.length === contest.tournament.teamSize;
        const available = asset.registration.status === 'APPROVED' && validRoster;
        const previous = [...contest.rounds].reverse().find(item => item.number < nextNumber && item.valuations.some(value => value.assetId === asset.id));
        const valuation = valueAsset(histories.get(rosterKey(memberIds)) ?? [], previous?.valuations.find(value => value.assetId === asset.id)?.price);
        const prevPlayers = playerSnapshotsFrom(previous?.valuations.find(value => value.assetId === asset.id)?.stats);
        const playerSnapshots = rules.selectionMode === 'PLAYERS'
          ? this.buildPlayerSnapshots(memberIds, histories, prevPlayers, rules.playerPositions, available)
          : [];
        for (const snap of playerSnapshots) {
          playerSelectionPool.push({ id: snap.userId, price: snap.price, rating: snap.rating, available, memberIds: [snap.userId], position: snap.position, registrationId: asset.registrationId, clubName: asset.name });
        }
        const rowStats = rules.selectionMode === 'PLAYERS' ? { ...valuation.stats, players: playerSnapshots } : valuation.stats;
        const row = await tx.fantasyValuation.create({ data: { roundId: created.id, assetId: asset.id, memberIds, available, price: valuation.price, rating: valuation.rating, stats: json(rowStats) } });
        values.push(row as unknown as Round['valuations'][number]);
      }
      if (rules.selectionMode === 'PLAYERS') {
        const calibrated = calibratePlayerPrices(playerSelectionPool, contest.budget, created.squadSize);
        const priceByUserId = new Map(calibrated.map(p => [p.id, p.price]));
        for (const item of playerSelectionPool) item.price = priceByUserId.get(item.id) ?? item.price;
        for (const val of values) {
          const s = record(val.stats);
          const snaps = Array.isArray(s.players) ? (s.players as PlayerValuationSnapshot[]) : [];
          if (!snaps.length) continue;
          const nextSnaps = snaps.map(snap => ({ ...snap, price: priceByUserId.get(snap.userId) ?? snap.price }));
          const nextStats = json({ ...s, players: nextSnaps });
          if (typeof (tx as unknown as { fantasyValuation?: { update?: typeof tx.fantasyValuation.update } }).fantasyValuation?.update === 'function') {
            await tx.fantasyValuation.update({ where: { id: val.id }, data: { stats: nextStats } });
          }
          val.stats = nextStats as never;
        }
      }
      await tx.fantasyRoundFixture.createMany({
        data: uniqueBatch.map(f => ({ contestId: contest.id, roundId: created.id, fixtureId: f.id, homeRegistrationId: f.homeRegistrationId, awayRegistrationId: f.awayRegistrationId })),
        skipDuplicates: true,
      });
      const selection = rules.selectionMode === 'PLAYERS'
        ? playerSelectionPool
        : values.map(value => ({ id: value.assetId, price: value.price, available: value.available,
            memberIds: [...value.memberIds, ...(contest.assets.find(asset => asset.id === value.assetId)?.initialMemberIds ?? [])] }));
      const roundObj: Round = {
        ...created,
        valuations: values,
        fixtures: uniqueBatch.map(f => ({
          contestId: contest.id, roundId: created.id, fixtureId: f.id, homeRegistrationId: f.homeRegistrationId, awayRegistrationId: f.awayRegistrationId, fixture: f,
        } as unknown as Round['fixtures'][number])),
      } as unknown as Round;
      const latestWithSquads = [...contest.rounds].reverse().find(r => contest.entries.some(e => e.squads.some(s => s.roundId === r.id)));
      contest.rounds.push(roundObj);
      await this.carryoverRoundSquads(tx, contest, roundObj, latestWithSquads, selection, playerSelectionPool, rules, now, null, locked);
      return roundObj;
    };
    let historiesCache: Map<string, HistoryGame[]> | null = null;
    const getHistories = async () => {
      if (!historiesCache) {
        await this.initializeAssets(tx, contest);
        const reloaded = await this.load(tx, contest.id);
        contest.assets = reloaded.assets;
        historiesCache = await this.history(tx, contest);
      }
      return historiesCache;
    };
    if (startedBatches.length && !contest.rounds.some(r => r.status === 'OPEN' && !r.fixtures.length)) {
      for (const round of contest.rounds) {
        if (round.status === 'LOCKED' && round.fixtures.length) {
          const scoring = this.scoringData(contest, round);
          const canonicalIds = new Set(scoring.canonical.map(fx => fx.id));
          const unresolved = round.fixtures.some(item => item.fixture.status !== 'CANCELLED' && !canonicalIds.has(item.fixtureId));
          if (!unresolved) {
            await this.recalculate(tx, contest, round, now, null);
            await tx.fantasyRound.update({ where: { id: round.id }, data: { status: 'FINALIZED', finalizedAt: now } });
            round.status = 'FINALIZED';
            round.finalizedAt = now;
            const scored = contest.entries
              .map(entry => ({ entryId: entry.id, userId: entry.managerUserId, points: entry.squads.find(s => s.roundId === round.id)?.points ?? 0 }))
              .filter(row => row.points > 0);
            const roundRanks = computeFantasyRankMap(scored);
            const roundPodium = scored
              .map(row => ({ userId: row.userId, rank: roundRanks.get(row.entryId) ?? 999 }))
              .filter(row => row.rank <= 3);
            await awardFantasyPodiumCoins(tx, round.id, roundPodium);
          }
        }
      }
      const histories = await getHistories();
      for (let i = 0; i < startedBatches.length; i++) {
        const batch = startedBatches[i];
        const created = await createAutoRound(batch.roundNumber, batch.uniqueBatch, histories, rules, true);
        await this.recalculate(tx, contest, created, now, null);
        const scoring = this.scoringData(contest, created);
        const canonicalIds = new Set(scoring.canonical.map(fx => fx.id));
        const unresolved = created.fixtures.some(item => item.fixture.status !== 'CANCELLED' && !canonicalIds.has(item.fixtureId));
        if (!unresolved && (i < startedBatches.length - 1 || futureBatches.length > 0)) {
          await tx.fantasyRound.update({ where: { id: created.id }, data: { status: 'FINALIZED', finalizedAt: now } });
          created.status = 'FINALIZED';
          created.finalizedAt = now;
          const scored = contest.entries
            .map(entry => ({ entryId: entry.id, userId: entry.managerUserId, points: entry.squads.find(s => s.roundId === created.id)?.points ?? 0 }))
            .filter(row => row.points > 0);
          const createdRanks = computeFantasyRankMap(scored);
          const createdPodium = scored
            .map(row => ({ userId: row.userId, rank: createdRanks.get(row.entryId) ?? 999 }))
            .filter(row => row.rank <= 3);
          await awardFantasyPodiumCoins(tx, created.id, createdPodium);
        }
      }
      await this.log(tx, contest, 'ROUND_AUTO_PROGRESSED', null, { createdRounds: startedBatches.length });
    }
    if (!contest.rounds.some(r => r.status === 'OPEN' || r.status === 'DRAFT') && futureBatches.length && contest.rounds.some(r => r.fixtures.length > 0)) {
      const histories = await getHistories();
      const nextFuture = futureBatches[0];
      await createAutoRound(nextFuture.roundNumber, nextFuture.uniqueBatch, histories, rules, false);
    }
  }
  private async finalizeIfAllResolved(tx: Prisma.TransactionClient, contest: Contest, round: Round, now: Date) {
    if (round.status !== 'LOCKED' || !round.fixtures.length) return;
    const scoring = this.scoringData(contest, round);
    const canonicalIds = new Set(scoring.canonical.map(fx => fx.id));
    const unresolved = round.fixtures.some(item => item.fixture.status !== 'CANCELLED' && !canonicalIds.has(item.fixtureId));
    if (unresolved) return;
    await this.recalculate(tx, contest, round, now, null);
    await tx.fantasyRound.update({ where: { id: round.id }, data: { status: 'FINALIZED', finalizedAt: now } });
    round.status = 'FINALIZED';
    round.finalizedAt = now;
    const scored = contest.entries
      .map(entry => ({ entryId: entry.id, userId: entry.managerUserId, points: entry.squads.find(s => s.roundId === round.id)?.points ?? 0 }))
      .filter(row => row.points > 0);
    const roundRanks = computeFantasyRankMap(scored);
    const roundPodium = scored
      .map(row => ({ userId: row.userId, rank: roundRanks.get(row.entryId) ?? 999 }))
      .filter(row => row.rank <= 3);
    await awardFantasyPodiumCoins(tx, round.id, roundPodium);
  }
  private async autoProgressContinuousWeekly(tx: Prisma.TransactionClient, contest: Contest, now: Date) {
    if (contest.status === 'DRAFT' || contest.status === 'CANCELLED') return;
    const rules = resolveFantasyRules(contest.rules);
    if (rules.autoCreateRounds !== 'CONTINUOUS_WEEKLY') return;
    const tournamentCompleted = contest.tournament.status === 'COMPLETED';
    if (contest.status === 'PAUSED' && !tournamentCompleted) return;
    const publishedRounds = contest.rounds.filter(r => r.status !== 'DRAFT');
    if (!publishedRounds.length) return;

    const fixtureFindMany = (tx as unknown as { fixture?: { findMany?: typeof tx.fixture.findMany } }).fixture?.findMany;
    const joinCreateMany = (tx as unknown as { fantasyRoundFixture?: { createMany?: typeof tx.fantasyRoundFixture.createMany } }).fantasyRoundFixture?.createMany;
    const joinUpdateMany = (tx as unknown as { fantasyRoundFixture?: { updateMany?: typeof tx.fantasyRoundFixture.updateMany } }).fantasyRoundFixture?.updateMany;
    const roundCreate = (tx as unknown as { fantasyRound?: { create?: typeof tx.fantasyRound.create } }).fantasyRound?.create;
    const roundUpdate = (tx as unknown as { fantasyRound?: { update?: typeof tx.fantasyRound.update } }).fantasyRound?.update;
    const valCreate = (tx as unknown as { fantasyValuation?: { create?: typeof tx.fantasyValuation.create } }).fantasyValuation?.create;
    const squadCreate = (tx as unknown as { fantasySquad?: { create?: typeof tx.fantasySquad.create } }).fantasySquad?.create;
    const submissionCount = (tx as unknown as { resultSubmission?: { count?: typeof tx.resultSubmission.count } }).resultSubmission?.count;
    if (typeof fixtureFindMany !== 'function' || typeof joinCreateMany !== 'function' || typeof roundUpdate !== 'function') return;

    const occupied = new Set(contest.rounds.flatMap(item => item.fixtures.map(f => f.fixtureId)));
    const candidates = await fixtureFindMany({
      where: {
        tournamentId: contest.tournamentId,
        publishedAt: { not: null },
        status: { not: 'CANCELLED' },
        homeRegistrationId: { not: null },
        awayRegistrationId: { not: null },
      },
      include: fixtureInclude,
      orderBy: [{ roundNumber: 'asc' }, { sequence: 'asc' }],
      take: 1000,
    });
    const unassigned = candidates.filter(f => !occupied.has(f.id) && f.homeRegistrationId && f.awayRegistrationId && f.homeRegistrationId !== f.awayRegistrationId);

    const attachBatch = async (round: Round, batch: typeof unassigned) => {
      if (!batch.length) return 0;
      const existingPairs = new Set(round.fixtures.map(item =>
        fixturePairKey(item.fixture, contest.tournament.competitionFormat, contest.tournament.legType),
      ));
      const uniqueBatch = batch.filter(f => {
        const key = fixturePairKey(f, contest.tournament.competitionFormat, contest.tournament.legType);
        if (existingPairs.has(key)) return false;
        existingPairs.add(key);
        return true;
      });
      if (!uniqueBatch.length) return 0;
      await joinCreateMany({
        data: uniqueBatch.map(f => ({
          contestId: contest.id,
          roundId: round.id,
          fixtureId: f.id,
          homeRegistrationId: f.homeRegistrationId,
          awayRegistrationId: f.awayRegistrationId,
        })),
        skipDuplicates: true,
      });
      round.fixtures.push(...uniqueBatch.map(f => ({
        contestId: contest.id,
        roundId: round.id,
        fixtureId: f.id,
        homeRegistrationId: f.homeRegistrationId,
        awayRegistrationId: f.awayRegistrationId,
        fixture: f,
      } as unknown as Round['fixtures'][number])));
      await this.log(tx, contest, 'ROUND_FIXTURES_AUTO_ATTACHED', null, {
        roundId: round.id,
        mode: 'CONTINUOUS_WEEKLY',
        attachedCount: uniqueBatch.length,
        fixtureIds: uniqueBatch.map(f => f.id),
      });
      return uniqueBatch.length;
    };

    const createWeeklyRound = async (
      initialFixtures: typeof unassigned,
      movedFixtureRows: Array<Round['fixtures'][number]>,
      sourceRound: Round | undefined,
      locked: boolean,
      deadlineAt: Date,
    ) => {
      if (typeof roundCreate !== 'function' || typeof valCreate !== 'function') return null;
      await this.initializeAssets(tx, contest);
      const reloaded = await this.load(tx, contest.id);
      contest.assets = reloaded.assets;
      const histories = await this.history(tx, contest);
      const nextNumber = Math.max(0, ...contest.rounds.map(r => r.number)) + 1;
      const created = await roundCreate({
        data: {
          contestId: contest.id,
          number: nextNumber,
          name: `Week ${nextNumber}`,
          deadlineAt,
          squadSize: contest.squadSize,
          status: locked ? 'LOCKED' : 'OPEN',
          openedAt: now,
          ...(locked ? { lockedAt: now } : {}),
        },
      });
      const values: Round['valuations'] = [];
      const playerSelectionPool: Array<{ id: string; price: number; rating: number; available: boolean; memberIds: string[]; position?: FantasyPosition; registrationId: string; clubName: string }> = [];
      for (const asset of contest.assets) {
        const memberIds = asset.registration.members.map(member => member.userId);
        const validRoster = contest.tournament.mode === 'SOLO' ? memberIds.length === 1 : contest.tournament.mode === 'DUO' ? memberIds.length === 2 : memberIds.length === contest.tournament.teamSize;
        const available = asset.registration.status === 'APPROVED' && validRoster;
        const previous = [...contest.rounds].reverse().find(item => item.number < nextNumber && item.valuations.some(value => value.assetId === asset.id));
        const valuation = valueAsset(histories.get(rosterKey(memberIds)) ?? [], previous?.valuations.find(value => value.assetId === asset.id)?.price);
        const prevPlayers = playerSnapshotsFrom(previous?.valuations.find(value => value.assetId === asset.id)?.stats);
        const playerSnapshots = rules.selectionMode === 'PLAYERS'
          ? this.buildPlayerSnapshots(memberIds, histories, prevPlayers, rules.playerPositions, available)
          : [];
        for (const snap of playerSnapshots) {
          playerSelectionPool.push({ id: snap.userId, price: snap.price, rating: snap.rating, available, memberIds: [snap.userId], position: snap.position, registrationId: asset.registrationId, clubName: asset.name });
        }
        const rowStats = rules.selectionMode === 'PLAYERS' ? { ...valuation.stats, players: playerSnapshots } : valuation.stats;
        const row = await valCreate({ data: { roundId: created.id, assetId: asset.id, memberIds, available, price: valuation.price, rating: valuation.rating, stats: json(rowStats) } });
        values.push(row as unknown as Round['valuations'][number]);
      }
      if (rules.selectionMode === 'PLAYERS') {
        const calibrated = calibratePlayerPrices(playerSelectionPool, contest.budget, created.squadSize);
        const priceByUserId = new Map(calibrated.map(p => [p.id, p.price]));
        for (const item of playerSelectionPool) item.price = priceByUserId.get(item.id) ?? item.price;
        for (const val of values) {
          const s = record(val.stats);
          const snaps = Array.isArray(s.players) ? (s.players as PlayerValuationSnapshot[]) : [];
          if (!snaps.length) continue;
          const nextSnaps = snaps.map(snap => ({ ...snap, price: priceByUserId.get(snap.userId) ?? snap.price }));
          const nextStats = json({ ...s, players: nextSnaps });
          if (typeof (tx as unknown as { fantasyValuation?: { update?: typeof tx.fantasyValuation.update } }).fantasyValuation?.update === 'function') {
            await tx.fantasyValuation.update({ where: { id: val.id }, data: { stats: nextStats } });
          }
          val.stats = nextStats as never;
        }
      }
      const roundObj: Round = {
        ...created,
        valuations: values,
        fixtures: [],
      } as unknown as Round;
      if (movedFixtureRows.length && sourceRound && typeof joinUpdateMany === 'function') {
        const movedIds = movedFixtureRows.map(item => item.fixtureId);
        await joinUpdateMany({
          where: { contestId: contest.id, roundId: sourceRound.id, fixtureId: { in: movedIds } },
          data: { roundId: created.id },
        });
        const movedSet = new Set(movedIds);
        sourceRound.fixtures = sourceRound.fixtures.filter(item => !movedSet.has(item.fixtureId));
        roundObj.fixtures.push(...movedFixtureRows.map(item => ({ ...item, roundId: created.id })));
      }
      await attachBatch(roundObj, initialFixtures);
      const selection = rules.selectionMode === 'PLAYERS'
        ? playerSelectionPool
        : values.map(value => ({ id: value.assetId, price: value.price, available: value.available,
            memberIds: [...value.memberIds, ...(contest.assets.find(asset => asset.id === value.assetId)?.initialMemberIds ?? [])] }));
      const latestWithSquads = [...contest.rounds].reverse().find(r => contest.entries.some(e => e.squads.some(s => s.roundId === r.id)));
      contest.rounds.push(roundObj);
      if (typeof squadCreate === 'function') {
        await this.carryoverRoundSquads(tx, contest, roundObj, latestWithSquads, selection, playerSelectionPool, rules, now, null, locked);
      }
      return roundObj;
    };

    if (tournamentCompleted) {
      let target = [...publishedRounds].reverse().find(r => r.status === 'LOCKED')
        ?? [...publishedRounds].reverse().find(r => r.status === 'OPEN')
        ?? publishedRounds[publishedRounds.length - 1];
      if (target.status === 'OPEN') {
        await this.lockRound(tx, contest, target, now, null);
      }
      if (unassigned.length > 0) {
        if (target.status === 'FINALIZED') {
          const created = await createWeeklyRound(unassigned, [], undefined, true, now);
          if (created) target = created;
        } else {
          await attachBatch(target, unassigned);
        }
      }
      for (const round of contest.rounds.filter(r => r.status === 'LOCKED')) {
        await this.recalculate(tx, contest, round, now, null);
        await this.finalizeIfAllResolved(tx, contest, round, now);
      }
      return;
    }

    if (contest.status !== 'OPEN') return;

    const intervalDays = rules.transferIntervalDays ?? 7;
    const isStarted = (f: typeof unassigned[number]) => this.isFixtureStarted(f as unknown as Round['fixtures'][number]['fixture']) || Boolean(f.scheduledAt && f.scheduledAt <= now);
    const startedUnassigned = unassigned.filter(isStarted);
    const startedIds = new Set(startedUnassigned.map(f => f.id));
    const upcomingUnassigned = unassigned.filter(f => !startedIds.has(f.id));

    const latestRound = publishedRounds[publishedRounds.length - 1];
    const cycleAnchor = latestRound.openedAt ?? latestRound.lockedAt ?? latestRound.deadlineAt ?? now;
    const weekEndMs = cycleAnchor.getTime() + intervalDays * 86_400_000;
    const weekDue = now.getTime() >= weekEndMs;

    if (startedUnassigned.length > 0) {
      let scoreTarget = [...publishedRounds].reverse().find(r => r.status === 'LOCKED');
      if (!scoreTarget) {
        const openCandidate = [...publishedRounds].reverse().find(r => r.status === 'OPEN');
        if (openCandidate && !(await this.hasActiveDeadlineExtension(tx, contest.id, openCandidate))) {
          await this.lockRound(tx, contest, openCandidate, now, null);
          scoreTarget = openCandidate;
        }
      }
      if (scoreTarget) {
        const attached = await attachBatch(scoreTarget, startedUnassigned);
        if (attached > 0) await this.recalculate(tx, contest, scoreTarget, now, null);
      } else {
        scoreTarget = (await createWeeklyRound(startedUnassigned, [], undefined, true, now)) ?? undefined;
        if (scoreTarget) await this.recalculate(tx, contest, scoreTarget, now, null);
      }
    }

    if (!weekDue) {
      const currentTarget = [...contest.rounds].reverse().find(r => r.status === 'LOCKED')
        ?? [...contest.rounds].reverse().find(r => r.status === 'OPEN');
      if (currentTarget && upcomingUnassigned.length > 0) {
        const withinWeek = upcomingUnassigned.filter(f => !f.scheduledAt || f.scheduledAt.getTime() < weekEndMs);
        const attached = await attachBatch(currentTarget, withinWeek);
        if (attached > 0 && currentTarget.fixtures.length > 0) {
          await this.recalculate(tx, contest, currentTarget, now, null);
        }
      }
      for (const round of contest.rounds.filter(r => r.status === 'LOCKED' && r.id !== currentTarget?.id)) {
        await this.finalizeIfAllResolved(tx, contest, round, now);
      }
      return;
    }

    if (contest.rounds.some(r => r.status === 'OPEN' || r.status === 'DRAFT')) return;
    if (latestRound.status !== 'LOCKED' && latestRound.status !== 'FINALIZED') return;
    if (latestRound.fixtures.length === 0 && upcomingUnassigned.length === 0) return;

    const fixed24h = rules.weeklyWindowMode === 'FIXED_24H';
    const target24hDeadline = new Date(now.getTime() + 24 * 3_600_000);
    let movableRows: Array<Round['fixtures'][number]> = [];
    if (latestRound.status === 'LOCKED' && latestRound.fixtures.length > 0 && typeof joinUpdateMany === 'function') {
      const candidateRows = latestRound.fixtures.filter(item =>
        !this.isFixtureStarted(item.fixture) &&
        item.fixture.status !== 'CANCELLED' &&
        (!item.fixture.scheduledAt || item.fixture.scheduledAt > (fixed24h ? target24hDeadline : now)) &&
        (item.fixture.match?.resultSubmissions?.length ?? 0) === 0,
      );
      const stayingCount = latestRound.fixtures.length - candidateRows.length;
      if (candidateRows.length > 0 && stayingCount > 0) {
        let hasPendingSubs = false;
        if (typeof submissionCount === 'function') {
          hasPendingSubs = (await submissionCount({ where: { match: { fixtureId: { in: candidateRows.map(r => r.fixtureId) } } } })) > 0;
        }
        if (!hasPendingSubs) movableRows = candidateRows;
      }
    }

    // In FIXED_24H mode, keep the round open for exactly 24 hours (6 days locked -> 7th day open 24h)
    // and only attach fixtures scheduled at or after the 24h close so no fixture starts mid-window.
    const eligibleUpcoming = fixed24h
      ? upcomingUnassigned.filter(f => !f.scheduledAt || f.scheduledAt.getTime() >= target24hDeadline.getTime())
      : upcomingUnassigned;
    const futureDates = [...movableRows.map(item => item.fixture.scheduledAt), ...upcomingUnassigned.map(f => f.scheduledAt)]
      .filter((d): d is Date => Boolean(d && d.getTime() >= now.getTime() + 6 * 3_600_000))
      .sort((a, b) => a.getTime() - b.getTime());
    const nextDeadline = fixed24h
      ? target24hDeadline
      : (futureDates[0] ?? new Date(now.getTime() + intervalDays * 86_400_000));
    const attachToNewRound = fixed24h
      ? eligibleUpcoming
      : upcomingUnassigned;
    const created = await createWeeklyRound(attachToNewRound, movableRows, latestRound, false, nextDeadline);
    if (!created) return;

    if (movableRows.length > 0) {
      await this.recalculate(tx, contest, latestRound, now, null);
    }
    for (const round of contest.rounds.filter(r => r.status === 'LOCKED')) {
      await this.finalizeIfAllResolved(tx, contest, round, now);
    }
    await this.log(tx, contest, 'WEEKLY_ROUND_AUTO_OPENED', null, {
      roundId: created.id,
      number: created.number,
      weeklyWindowMode: rules.weeklyWindowMode ?? 'ROLLING',
      attachedFixtures: attachToNewRound.length,
      movedUnstartedFixtures: movableRows.length,
      deadlineAt: nextDeadline.toISOString(),
    });
  }
  private readonly lastReconcileAt = new Map<string, number>();
  private readonly pendingReconcile = new Map<string, Promise<void>>();
  private async reconcileForRead(id: string) {
    const existing = this.pendingReconcile.get(id);
    if (existing) return existing;
    const now = Date.now();
    if (now - (this.lastReconcileAt.get(id) ?? 0) < 15_000) return;
    const work = this.reconcile(id).finally(() => {
      if (this.pendingReconcile.get(id) === work) this.pendingReconcile.delete(id);
    });
    this.pendingReconcile.set(id, work);
    return work;
  }
  private async reconcile(id: string) {
    await this.locked(id, async (tx, contest, now) => {
      if (contest.status === 'DRAFT' || contest.status === 'CANCELLED') return;
      const contestRules = resolveFantasyRules(contest.rules);
      const autoMode = contestRules.allowPreFixtureRounds === true && contestRules.autoCreateRounds === 'PER_MATCHDAY';
      const continuousWeekly = contestRules.autoCreateRounds === 'CONTINUOUS_WEEKLY';
      for (const round of contest.rounds) {
        const startedOpen = (autoMode || continuousWeekly) && round.status === 'OPEN' && round.fixtures.some(item => this.isFixtureStarted(item.fixture)) && !(await this.hasActiveDeadlineExtension(tx, contest.id, round));
        if (round.status === 'OPEN' && (round.deadlineAt <= now || startedOpen)) await this.lockRound(tx, contest, round, now, null);
        if (autoMode && round.status === 'LOCKED' && !round.fixtures.length) await this.autoAttachPreFixtureRound(tx, contest, round);
        if (['LOCKED', 'FINALIZED'].includes(round.status) || (round.status === 'OPEN' && round.fixtures.length > 0)) {
          await this.recalculate(tx, contest, round, now);
        }
      }
      await this.autoAdvancePreFixtureRounds(tx, contest, now);
      if (continuousWeekly) await this.autoProgressContinuousWeekly(tx, contest, now);
    });
    if (this.lastReconcileAt.size > 500) this.lastReconcileAt.clear();
    this.lastReconcileAt.set(id, Date.now());
  }
  private async recalculate(tx: Prisma.TransactionClient, contest: Contest, round: Round, now: Date, actor: string | null = null) {
    const scoring = this.scoringData(contest, round);
    const source = hash({ scoringEngine: 2, rules: contest.rules, opportunities: scoring.opportunities.map(fixture => [fixture.id, fixture.status === 'CANCELLED', fixture.homeRegistrationId, fixture.awayRegistrationId]),
      results: scoring.canonical.map(fixture => [fixture.id, fixture.match!.confirmedResult]),
      live: scoring.live.map(fixture => [fixture.id, fixture.games]),
      rosters: scoring.assets.map(asset => [asset.id, asset.memberIds]) });
    const wasFinalized = round.status === 'FINALIZED';
    const canonicalIds = new Set(scoring.canonical.map(fixture => fixture.id));
    const unresolved = round.fixtures.some(item => item.fixture.status !== 'CANCELLED' && !canonicalIds.has(item.fixtureId));
    if (wasFinalized && unresolved) {
      await tx.fantasyRound.update({ where: { id: round.id }, data: { status: 'LOCKED', finalizedAt: null } });
      round.status = 'LOCKED'; round.finalizedAt = null;
      const completed = contest.status === 'COMPLETED';
      if (completed) {
        await tx.fantasyContest.update({ where: { id: contest.id }, data: { status: 'PAUSED' } });
        contest.status = 'PAUSED';
      }
      await this.log(tx, contest, 'FINALIZATION_REOPENED', actor, { roundId: round.id,
        reason: 'Official source is disputed, reversed or no longer a verified completed result.', completedContestPaused: completed });
    }
    const isOpenRound = round.status === 'OPEN';
    const openHasLiveOrScored = isOpenRound && (scoring.canonical.length > 0 || scoring.live.length > 0);
    if (isOpenRound && !openHasLiveOrScored && round.sourceHash === null) return;
    const administrators = isOpenRound ? await this.administratorManagers(tx, contest) : new Set<string>();
    const hasScores = scoring.canonical.length > 0 || scoring.live.length > 0;
    const missingSquadBreakdown = hasScores && contest.entries.some(entry =>
      (!isOpenRound || !administrators.has(entry.managerUserId)) &&
      entry.squads.some(sq => sq.roundId === round.id && (Boolean(sq.lockedAt) || isOpenRound) && (!Array.isArray(sq.breakdown) || (sq.breakdown as unknown[]).length === 0)));
    if (source === round.sourceHash && !missingSquadBreakdown) return;
    const revision = round.revision + 1;
    const resolvedRules = resolveFantasyRules(contest.rules);
    const prevRows: Array<{ entryId: string; points: number }> = [];
    const newRows: Array<{ entryId: string; points: number }> = [];
    const changedEntries = new Map<string, { managerUserId: string; newPoints: number }>();
    if (!isOpenRound) {
      for (const entry of contest.entries) {
        const lockedSquad = entry.squads.find(item => item.roundId === round.id && Boolean(item.lockedAt));
        if (lockedSquad) prevRows.push({ entryId: entry.id, points: lockedSquad.points });
      }
    }
    const prevRanks = !isOpenRound ? computeFantasyRankMap(prevRows.filter(row => row.points > 0)) : new Map<string, number>();
    for (const entry of contest.entries) for (const squad of entry.squads.filter(item => item.roundId === round.id && (item.lockedAt || (isOpenRound && !administrators.has(entry.managerUserId))))) {
      const previousPoints = squad.points;
      const points = scoreSquad(picksFrom(squad.picks), squad.captainAssetId, squad.viceCaptainAssetId, scoring.assets, scoring.opportunities,
        scoring.canonical, contest.tournament.mode, squad.transferPenaltyPoints, resolvedRules, scoring.live);
      await tx.fantasySquad.update({ where: { id: squad.id }, data: { points: points.points, breakdown: json(points.breakdown) } });
      squad.points = points.points;
      squad.breakdown = json(points.breakdown) as never;
      if (!isOpenRound) newRows.push({ entryId: entry.id, points: points.points });
      // Existing notification enum; no new push subsystem or monetary rewards.
      if (!isOpenRound && points.points !== previousPoints) {
        changedEntries.set(entry.id, { managerUserId: entry.managerUserId, newPoints: points.points });
        await tx.notification.upsert({ where: { dedupeKey: `fantasy:${entry.id}:${round.id}:${revision}` },
          create: { userId: entry.managerUserId, type: 'STATISTICS_UPDATED', title: 'Arena Fantasy points updated',
            message: `${round.name}: ${(points.points / 100).toFixed(2)} points after official result reconciliation.`, href: `/fantasy/${contest.id}`,
            entityType: 'FantasyRound', entityId: round.id, dedupeKey: `fantasy:${entry.id}:${round.id}:${revision}`, eventAt: now }, update: {} });
      }
    }
    if (!isOpenRound && changedEntries.size > 0) {
      const newRankedRows = newRows.filter(row => row.points > 0);
      const newRanks = computeFantasyRankMap(newRankedRows);
      for (const [entryId, info] of changedEntries) {
        if (info.newPoints <= 0) continue;
        const prevRank = prevRanks.get(entryId) ?? null;
        const newRank = newRanks.get(entryId) ?? null;
        if (newRank === null) continue;
        const enteredTop3 = newRank <= 3 && ((prevRank !== null && prevRank > 3) || (prevRank === null && newRankedRows.length >= 4));
        if (enteredTop3) {
          const dedupeKey = `fantasy:top3:${entryId}:${round.id}:r${newRank}`;
          await tx.notification.upsert({ where: { dedupeKey },
            create: { userId: info.managerUserId, type: 'ACHIEVEMENT_RECEIVED', title: `Arena Fantasy Top ${newRank}!`,
              message: `You broke into #${newRank} in ${round.name} with ${(info.newPoints / 100).toFixed(2)} pts. Keep the momentum going!`,
              href: `/fantasy/${contest.id}`, entityType: 'FantasyRound', entityId: round.id, dedupeKey, eventAt: now }, update: {} });
        }
        if (prevRank !== null && prevRank - newRank >= 2) {
          const gain = prevRank - newRank;
          const dedupeKey = `fantasy:rank-jump:${entryId}:${round.id}:${revision}`;
          await tx.notification.upsert({ where: { dedupeKey },
            create: { userId: info.managerUserId, type: 'STATISTICS_UPDATED', title: `Up ${gain} spots in ${round.name}`,
              message: `You climbed from #${prevRank} to #${newRank} (${(info.newPoints / 100).toFixed(2)} pts).`,
              href: `/fantasy/${contest.id}`, entityType: 'FantasyRound', entityId: round.id, dedupeKey, eventAt: now }, update: {} });
        }
      }
    }
    await tx.fantasyRound.update({ where: { id: round.id }, data: { sourceHash: source, revision, lastScoredAt: now } });
    await this.log(tx, contest, 'SCORES_RECALCULATED', actor, { roundId: round.id, revision, previousHash: round.sourceHash, sourceHash: source, verifiedResults: scoring.canonical.length, finalized: round.status === 'FINALIZED', previouslyFinalized: wasFinalized });
    round.sourceHash = source; round.revision = revision;
    this.invalidateBallonCache();
  }

  private async history(tx: Prisma.TransactionClient, contest: Contest) {
    const userIds = contest.assets.flatMap(asset => asset.registration.members.map(member => member.userId));
    if (!userIds.length) return new Map<string, HistoryGame[]>();
    const playersMode = resolveFantasyRules(contest.rules).selectionMode === 'PLAYERS';
    // In PLAYERS mode, evaluate each player's career across SOLO, DUO, and TEAM tournaments
    // strictly within the contest's league or PUBLIC tournaments (no private-league leaks).
    const fixtures = await tx.fixture.findMany({ where: {
      tournament: {
        ...(playersMode ? {} : { mode: contest.tournament.mode }),
        OR: [{ leagueId: contest.tournament.leagueId }, { visibility: 'PUBLIC' }],
      },
      match: { status: 'COMPLETED', confirmedResultSubmissionId: { not: null } },
      OR: [{ homeRegistration: { members: { some: { userId: { in: userIds } } } } }, { awayRegistration: { members: { some: { userId: { in: userIds } } } } },
        // Historical memberships may have been replaced in place; use the same
        // verified APPLY roster predicate as PlayerCareerService as well.
        { match: { confirmedResult: { is: { statEvents: { some: { type: 'APPLY', OR: userIds.flatMap(userId => [
          { payload: { path: ['home', 'userIds'], array_contains: [userId] } },
          { payload: { path: ['away', 'userIds'], array_contains: [userId] } },
        ]) } } } } } }] },
      include: fixtureInclude, orderBy: { updatedAt: 'desc' }, take: 5000 });
    const histories = new Map<string, HistoryGame[]>();
    // Canonicalize within each tournament so a repeated opponent in separate
    // tournaments remains a separate verified performance sample.
    const canonicalIds = new Set<string>();
    const tournamentModes = new Map<string, string>();
    const tournaments = await tx.tournament.findMany({ where: { id: { in: [...new Set(fixtures.map(fixture => fixture.tournamentId))] } }, select: { id: true, mode: true, competitionFormat: true, legType: true } });
    for (const tournament of tournaments) {
      const tournamentId = tournament.id;
      tournamentModes.set(tournamentId, tournament.mode);
      const canonical = canonicalFantasyFixtures(fixtures.filter(fixture => fixture.tournamentId === tournamentId), tournament.competitionFormat, tournament.legType);
      for (const fixture of canonical) canonicalIds.add(fixture.id);
    }
    for (const fixture of fixtures.filter(item => canonicalIds.has(item.id)).sort((a, b) =>
      (a.match?.confirmedResult?.reviewedAt ?? a.updatedAt).getTime() - (b.match?.confirmedResult?.reviewedAt ?? b.updatedAt).getTime() || a.id.localeCompare(b.id))) {
        const result = fixture.match!.confirmedResult!;
        const payload = record(result.statEvents.find(event => event.type === 'APPLY')?.payload);
        const fixtureMode = tournamentModes.get(fixture.tournamentId) ?? contest.tournament.mode;
        for (const sideName of ['home', 'away'] as const) {
          const side = record(payload[sideName]);
          const roster = Array.isArray(side.userIds) ? side.userIds.filter((id): id is string => typeof id === 'string') : [];
          const key = [...roster].sort().join(',');
          if (!key) continue;
          const values = histories.get(key) ?? [];
          const games = ['DUO', 'TEAM'].includes(fixtureMode) ? parseDuoGames(result.duoGames) : undefined;
          const divisor = games?.length ?? 1;
          values.push({ scored: (sideName === 'home' ? result.homeScore : result.awayScore) / divisor,
            conceded: (sideName === 'home' ? result.awayScore : result.homeScore) / divisor });
          histories.set(key, values);
          if (games?.length) {
            for (const g of games) {
              const pId = sideName === 'home' ? g.homePlayerId : g.awayPlayerId;
              const pArr = histories.get(`player:${pId}`) ?? [];
              pArr.push({ scored: sideName === 'home' ? g.homeGoals : g.awayGoals, conceded: sideName === 'home' ? g.awayGoals : g.homeGoals });
              histories.set(`player:${pId}`, pArr);
            }
          } else {
            // Divide legacy non-aggregate DUO/TEAM scores across roster members so team totals never inflate individual ratings.
            const divisorLegacy = Math.max(1, roster.length);
            for (const pId of roster) {
              const pArr = histories.get(`player:${pId}`) ?? [];
              pArr.push({
                scored: (sideName === 'home' ? result.homeScore : result.awayScore) / divisorLegacy,
                conceded: (sideName === 'home' ? result.awayScore : result.homeScore) / divisorLegacy,
              });
              histories.set(`player:${pId}`, pArr);
            }
          }
        }
    }
    return histories;
  }
  private async initializeAssets(tx: Prisma.TransactionClient, contest: { id: string; tournamentId: string }) {
    const registrations = await tx.tournamentRegistration.findMany({ where: { tournamentId: contest.tournamentId, status: 'APPROVED' }, include: registrationInclude });
    for (const registration of registrations) {
      if (!registration.members.length) continue;
      const value = valueAsset([]);
      await tx.fantasyAsset.upsert({ where: { contestId_registrationId: { contestId: contest.id, registrationId: registration.id } },
        create: { contestId: contest.id, registrationId: registration.id, name: registration.entryName || registration.members.map(member => nameOf(member.user)).join(' + '),
          initialMemberIds: registration.members.map(member => member.userId), currentPrice: value.price, rating: value.rating, provisional: true, stats: json(value.stats) }, update: {} });
    }
  }
  async createContest(userId: string, tournamentId: string, dto: CreateFantasyContestDto) {
    this.requireEnabled(); await this.authorization.assertCanManageTournamentPermission(userId, tournamentId, 'MANAGE_SETTINGS');
    return this.prisma.$transactionWithRetry(async tx => {
      await tx.$queryRaw`SELECT id FROM tournaments WHERE id = ${tournamentId}::uuid FOR UPDATE`;
      const tournament = await tx.tournament.findUnique({ where: { id: tournamentId } });
      if (!tournament || ['COMPLETED', 'CANCELLED'].includes(tournament.status)) throw new BadRequestException('Choose a tournament that has not finished.');
      if (await tx.fantasyContest.findUnique({ where: { tournamentId } })) throw new ConflictException('This tournament already has a Fantasy contest.');
      const selectionMode = dto.selectionMode ?? 'REGISTRATIONS';
      const maxPlayersPerClub = selectionMode === 'PLAYERS' ? (dto.maxPlayersPerClub ?? 2) : 0;
      const contestRules = { ...FANTASY_RULES, transferCadence: dto.transferCadence ?? 'WEEKLY', allowAdminParticipation: dto.allowAdminParticipation ?? false, allowLateJoin: dto.allowLateJoin ?? false, allowPreFixtureRounds: dto.allowPreFixtureRounds ?? false, autoCreateRounds: dto.autoCreateRounds ?? 'MANUAL', selectionMode, enforcePositions: selectionMode === 'PLAYERS' && tournament.mode !== 'SOLO' && dto.enforcePositions === true, maxPlayersPerClub };
      const contest = await tx.fantasyContest.create({ data: { tournamentId, createdByUserId: userId, name: dto.name?.trim() || `${tournament.name} Fantasy`,
        budget: dto.budget ?? 100, squadSize: dto.squadSize ?? (selectionMode === 'PLAYERS' && tournament.mode !== 'SOLO' ? 7 : tournament.mode === 'SOLO' ? 5 : 3), freeTransfers: dto.freeTransfers ?? 2,
        transferPenalty: dto.transferPenalty ?? 4, rules: json(contestRules) } });
      await this.initializeAssets(tx, contest);
      await this.log(tx, contest, 'CONTEST_CREATED', userId, { rules: contestRules, budget: contest.budget, squadSize: contest.squadSize });
      return ok({ contestId: contest.id });
    }, { isolationLevel: 'Serializable', timeout: 30000 });
  }
  private async validateRoundFixtures(tx: Prisma.TransactionClient, contest: Contest, fixtureIds: string[], deadline: Date, now: Date, roundId?: string) {
    if (!Number.isFinite(deadline.getTime()) || deadline <= now) throw new BadRequestException('The selection deadline must be in the future.');
    if (!fixtureIds.length) {
      if (resolveFantasyRules(contest.rules).allowPreFixtureRounds === true) return [];
      throw new BadRequestException('Choose distinct tournament fixtures.');
    }
    if (fixtureIds.length > 500 || new Set(fixtureIds).size !== fixtureIds.length) throw new BadRequestException('Choose distinct tournament fixtures.');
    const fixtures = await tx.fixture.findMany({ where: { id: { in: fixtureIds }, tournamentId: contest.tournamentId }, include: fixtureInclude });
    if (fixtures.length !== fixtureIds.length) throw new BadRequestException('Every fixture must belong to this tournament.');
    const occupied = contest.rounds.filter(round => round.id !== roundId).flatMap(round => round.fixtures.map(item => item.fixtureId));
    if (fixtureIds.some(id => occupied.includes(id))) throw new BadRequestException('A fixture can score in only one Fantasy round.');
    if (fixtures.some(fixture => ['LIVE', 'COMPLETED', 'CANCELLED'].includes(fixture.status) || fixture.match?.confirmedResultSubmissionId ||
      ['LIVE', 'COMPLETED'].includes(fixture.match?.status ?? '') || safeDuoGameCount(fixture.match?.duoGameProgress) > 0 ||
      (fixture.scheduledAt && fixture.scheduledAt < deadline))) throw new BadRequestException('Choose unplayed fixtures and a deadline no later than their earliest start.');
    if (await tx.resultSubmission.count({ where: { match: { fixtureId: { in: fixtureIds } } } })) throw new BadRequestException('Fixtures with existing result submissions cannot be added to a Fantasy round.');
    return fixtures;
  }
  async createRound(userId: string, id: string, dto: CreateFantasyRoundDto) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest, now) => {
      this.assertManagementVersion(contest, dto.expectedVersion);
      if (['COMPLETED', 'CANCELLED'].includes(contest.status)) throw new ConflictException('This contest has finished.');
      const deadline = new Date(dto.deadlineAt);
      await this.validateRoundFixtures(tx, contest, dto.fixtureIds, deadline, now);
      const effectiveTime = (item: Round) => (item.status === 'OPEN' || item.status === 'DRAFT' ? item.deadlineAt : (item.lockedAt ?? item.deadlineAt));
      const number = Math.max(0, ...contest.rounds.map(round => round.number)) + 1;
      const previous = contest.rounds.find(round => round.number === number - 1);
      if (previous && effectiveTime(previous) >= deadline) throw new BadRequestException('Round deadlines must follow their tournament order.');
      const round = await tx.fantasyRound.create({ data: { contestId: id, number, name: dto.name.trim(), deadlineAt: deadline,
        squadSize: dto.squadSize ?? contest.squadSize, fixtures: { create: dto.fixtureIds.map(fixtureId => ({ fixtureId })) } } });
      await this.log(tx, contest, 'ROUND_CREATED', userId, { roundId: round.id, name: dto.name, deadlineAt: dto.deadlineAt, fixtureIds: dto.fixtureIds, squadSize: round.squadSize });
      return ok({ roundId: round.id });
    });
  }
  async updateRound(userId: string, id: string, roundId: string, dto: UpdateFantasyRoundDto) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest, now) => {
      this.assertManagementVersion(contest, dto.expectedVersion);
      const round = contest.rounds.find(item => item.id === roundId);
      if (!round) throw new NotFoundException('Fantasy round could not be found.');
      if (round.status !== 'DRAFT' || ['COMPLETED', 'CANCELLED'].includes(contest.status)) throw new ConflictException('Only draft rounds can be changed. Open round deadlines, fixtures and squad sizes are frozen.');
      const deadline = dto.deadlineAt ? new Date(dto.deadlineAt) : round.deadlineAt;
      const fixtureIds = dto.fixtureIds ?? round.fixtures.map(item => item.fixtureId);
      await this.validateRoundFixtures(tx, contest, fixtureIds, deadline, now, roundId);
      const effectiveTime = (item: Round) => (item.status === 'OPEN' || item.status === 'DRAFT' ? item.deadlineAt : (item.lockedAt ?? item.deadlineAt));
      if (contest.rounds.some(item => (item.number < round.number && effectiveTime(item) >= deadline) || (item.number > round.number && effectiveTime(item) <= deadline))) throw new BadRequestException('Round deadlines must follow their tournament order.');
      if (dto.fixtureIds) await tx.fantasyRoundFixture.deleteMany({ where: { roundId } });
      await tx.fantasyRound.update({ where: { id: roundId }, data: { name: dto.name?.trim(), deadlineAt: deadline, squadSize: dto.squadSize,
        ...(dto.fixtureIds ? { fixtures: { create: fixtureIds.map(fixtureId => ({ fixtureId })) } } : {}) } });
      await this.log(tx, contest, 'ROUND_UPDATED', userId, { roundId, name: dto.name, deadlineAt: dto.deadlineAt, fixtureIds: dto.fixtureIds, squadSize: dto.squadSize });
      return ok({ roundId });
    });
  }
  async extendRoundDeadline(userId: string, id: string, roundId: string, dto: ExtendFantasyRoundDeadlineDto) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest, now) => {
      this.assertManagementVersion(contest, dto.expectedVersion);
      const round = contest.rounds.find(item => item.id === roundId);
      if (!round) throw new NotFoundException('Fantasy round could not be found.');
      if (['COMPLETED', 'CANCELLED'].includes(contest.status)) {
        throw new ConflictException('Closed contests cannot extend round deadlines.');
      }
      if (!['OPEN', 'LOCKED'].includes(round.status)) {
        throw new ConflictException(round.status === 'DRAFT' ? 'Use Edit draft to change draft round deadlines.' : 'Finalized rounds cannot be reopened.');
      }
      if (contest.rounds.some(item => item.number > round.number && item.status !== 'DRAFT')) {
        throw new ConflictException('Cannot reopen an earlier round after a later round has opened.');
      }
      const deadline = new Date(dto.deadlineAt);
      if (!Number.isFinite(deadline.getTime()) || deadline <= now) {
        throw new BadRequestException('The new selection deadline must be in the future.');
      }
      // Historical LOCKED/FINALIZED rounds may carry auto-generated future deadlineAt values
      // past their actual lockedAt; compare against lockedAt for closed rounds so admins are never blocked.
      const effectiveTime = (item: Round) => (item.status === 'OPEN' || item.status === 'DRAFT' ? item.deadlineAt : (item.lockedAt ?? item.deadlineAt));
      if (contest.rounds.some(item => (item.number < round.number && effectiveTime(item) >= deadline) || (item.number > round.number && effectiveTime(item) <= deadline))) {
        throw new BadRequestException('Round deadlines must follow their tournament order.');
      }
      const previousStatus = round.status;
      const previousDeadlineAt = round.deadlineAt;
      const hadStartedFixtures = round.fixtures.some(item => ['LIVE', 'COMPLETED'].includes(item.fixture.status) || ['LIVE', 'COMPLETED'].includes(item.fixture.match?.status ?? '') ||
        Boolean(item.fixture.match?.confirmedResultSubmissionId) || safeDuoGameCount(item.fixture.match?.duoGameProgress) > 0);
      if (previousStatus === 'LOCKED') {
        await tx.fantasySquad.updateMany({ where: { roundId }, data: { lockedAt: null } });
      }
      await tx.fantasyRound.update({
        where: { id: roundId },
        data: { status: 'OPEN', deadlineAt: deadline, lockedAt: null, sourceHash: null },
      });
      await this.log(tx, contest, 'ROUND_DEADLINE_EXTENDED', userId, {
        roundId,
        previousStatus,
        previousDeadlineAt,
        deadlineAt: deadline,
        reopened: previousStatus === 'LOCKED',
        hadStartedFixtures,
      });
      return ok({ roundId, status: 'OPEN' as const, deadlineAt: deadline.toISOString(), reopened: previousStatus === 'LOCKED' });
    });
  }
  private async openRound(tx: Prisma.TransactionClient, contest: Contest, round: Round, now: Date, actor: string) {
    this.requireStartedTournament(contest);
    if (round.status !== 'DRAFT') throw new ConflictException('Only draft rounds can open.');
    if (contest.rounds.some(item => item.number < round.number && item.status !== 'FINALIZED') ||
      contest.rounds.some(item => item.id !== round.id && ['OPEN', 'LOCKED'].includes(item.status))) throw new ConflictException('Finalize the previous round before opening the next one.');
    if (!Number.isFinite(round.deadlineAt.getTime()) || round.deadlineAt <= now) throw new BadRequestException('Set a selection deadline in the future before opening this round.');
    const rawFixtureIds = round.fixtures.map(item => item.fixtureId);
    if (!rawFixtureIds.length && resolveFantasyRules(contest.rules).allowPreFixtureRounds !== true) throw new BadRequestException('Assign tournament fixtures before opening this round.');
    const fixtures = rawFixtureIds.length ? await this.validateRoundFixtures(tx, contest, rawFixtureIds, round.deadlineAt, now, round.id) : [];
    if (fixtures.some(fixture => !fixture.publishedAt)) throw new ConflictException('Publish every selected fixture before opening this Fantasy round.');
    if (fixtures.some(fixture => !fixture.homeRegistrationId || !fixture.awayRegistrationId || fixture.homeRegistrationId === fixture.awayRegistrationId)) throw new BadRequestException('Resolve both registrations in every fixture before opening the round.');
    if (new Set(fixtures.map(fixture => fixturePairKey(fixture, contest.tournament.competitionFormat, contest.tournament.legType))).size !== fixtures.length) throw new BadRequestException('Remove duplicate logical fixtures before opening the round.');
    await this.initializeAssets(tx, contest);
    const fresh = await this.load(tx, contest.id);
    contest.assets = fresh.assets;
    const histories = await this.history(tx, contest);
    const participants = fixtures.length ? new Set(fixtures.flatMap(fixture => [fixture.homeRegistrationId, fixture.awayRegistrationId])) : null;
    const rules = resolveFantasyRules(contest.rules);
    const values: Round['valuations'] = [];
    const playerSelectionPool: Array<{ id: string; price: number; rating: number; available: boolean; memberIds: string[]; position?: FantasyPosition; registrationId: string; clubName: string }> = [];
    for (const asset of contest.assets) {
      const memberIds = asset.registration.members.map(member => member.userId);
      const validRoster = contest.tournament.mode === 'SOLO' ? memberIds.length === 1 : contest.tournament.mode === 'DUO' ? memberIds.length === 2 : memberIds.length === contest.tournament.teamSize;
      const available = asset.registration.status === 'APPROVED' && (!participants || participants.has(asset.registrationId)) && validRoster;
      const previous = [...contest.rounds].reverse().find(item => item.number < round.number && item.valuations.some(value => value.assetId === asset.id));
      const valuation = valueAsset(histories.get([...memberIds].sort().join(',')) ?? [], previous?.valuations.find(item => item.assetId === asset.id)?.price);
      const prevPlayers = playerSnapshotsFrom(previous?.valuations.find(item => item.assetId === asset.id)?.stats);
      const playerSnapshots = rules.selectionMode === 'PLAYERS'
        ? this.buildPlayerSnapshots(memberIds, histories, prevPlayers, rules.playerPositions, available)
        : [];
      for (const snap of playerSnapshots) {
        playerSelectionPool.push({ id: snap.userId, price: snap.price, rating: snap.rating, available, memberIds: [snap.userId], position: snap.position, registrationId: asset.registrationId, clubName: asset.name });
      }
      const rowStats = rules.selectionMode === 'PLAYERS' ? { ...valuation.stats, players: playerSnapshots } : valuation.stats;
      const row = await tx.fantasyValuation.create({ data: { roundId: round.id, assetId: asset.id, memberIds,
        available, price: valuation.price, rating: valuation.rating, stats: json(rowStats) } });
      values.push(row);
      await tx.fantasyAsset.update({ where: { id: asset.id }, data: { currentPrice: valuation.price, rating: valuation.rating,
        provisional: valuation.provisional, stats: json(rowStats), initialMemberIds: [...new Set([...asset.initialMemberIds, ...memberIds])] } });
    }
    if (rules.selectionMode === 'PLAYERS') {
      const calibrated = calibratePlayerPrices(playerSelectionPool.filter(item => item.available), contest.budget, round.squadSize);
      const priceByUserId = new Map(calibrated.map(p => [p.id, p.price]));
      for (const item of playerSelectionPool) item.price = priceByUserId.get(item.id) ?? item.price;
      for (const val of values) {
        const s = record(val.stats);
        const snaps = Array.isArray(s.players) ? (s.players as PlayerValuationSnapshot[]) : [];
        if (!snaps.length) continue;
        const nextSnaps = snaps.map(snap => ({ ...snap, price: priceByUserId.get(snap.userId) ?? snap.price }));
        const nextStats = json({ ...s, players: nextSnaps });
        if (typeof (tx as unknown as { fantasyValuation?: { update?: typeof tx.fantasyValuation.update } }).fantasyValuation?.update === 'function') {
          await tx.fantasyValuation.update({ where: { id: val.id }, data: { stats: nextStats } });
        }
        val.stats = nextStats as never;
      }
      const rawOpenFormation = rules.enforcePositions === true ? squadFormation(round.squadSize) : undefined;
      const clubCap = rules.maxPlayersPerClub ?? 2;
      const jointOpenCost = rawOpenFormation && clubCap > 0
        ? minConstrainedSquadCost(playerSelectionPool, round.squadSize, rawOpenFormation, clubCap)
        : null;
      const jointOpenOk = jointOpenCost !== null;
      const useFormation = rawOpenFormation && (jointOpenOk || minFormationCost(playerSelectionPool, round.squadSize, rawOpenFormation) !== null)
        ? rawOpenFormation
        : undefined;
      const clubMinCost = clubCap > 0 ? minClubCapCost(playerSelectionPool, round.squadSize, clubCap) : null;
      const useClubCap = clubCap > 0 && (jointOpenOk || (!useFormation && clubMinCost !== null)) ? clubCap : undefined;
      const minCost = jointOpenCost === MIN_COST_INDETERMINATE
        ? (() => {
            const formMin = rawOpenFormation ? minFormationCost(playerSelectionPool, round.squadSize, rawOpenFormation) : null;
            return formMin !== null && clubMinCost !== null ? Math.max(formMin, clubMinCost) : null;
          })()
        : jointOpenCost !== null
          ? jointOpenCost
          : useFormation
            ? minFormationCost(playerSelectionPool, round.squadSize, useFormation)
            : useClubCap
              ? clubMinCost
              : (() => {
                  const elig = playerSelectionPool.filter(item => item.available).sort((a, b) => a.price - b.price);
                  return elig.length >= round.squadSize ? elig.slice(0, round.squadSize).reduce((sum, value) => sum + value.price, 0) : null;
                })();
      if (minCost === null || minCost > contest.budget) throw new BadRequestException('This round cannot fit a valid squad. Reduce the draft squad size or combine more fixtures before opening.');
    } else {
      const eligible = values.filter(value => value.available).sort((a, b) => a.price - b.price);
      if (eligible.length < round.squadSize || eligible.slice(0, round.squadSize).reduce((sum, value) => sum + value.price, 0) > contest.budget) throw new BadRequestException('This round cannot fit a valid squad. Reduce the draft squad size or combine more fixtures before opening.');
    }
    for (const fixture of fixtures) await tx.fantasyRoundFixture.update({ where: { contestId_fixtureId: { contestId: contest.id, fixtureId: fixture.id } },
      data: { homeRegistrationId: fixture.homeRegistrationId, awayRegistrationId: fixture.awayRegistrationId } });
    await tx.fantasyRound.update({ where: { id: round.id }, data: { status: 'OPEN', openedAt: now } });
    await this.log(tx, contest, 'ROUND_OPENED', actor, { roundId: round.id, deadlineAt: round.deadlineAt, squadSize: round.squadSize,
      valuations: values.map(value => ({ assetId: value.assetId, price: value.price, memberIds: value.memberIds, available: value.available })) });
    // A valid unchanged prior squad carries forward; reduced-size knockout rounds
    // and invalid/over-budget carryovers need a manager selection before deadline.
    const previousRound = [...contest.rounds].reverse().find(item => item.number < round.number && contest.entries.some(e => e.squads.some(s => s.roundId === item.id)));
    const selection = rules.selectionMode === 'PLAYERS'
      ? playerSelectionPool
      : values.map(value => ({ id: value.assetId, price: value.price, available: value.available,
          memberIds: [...value.memberIds, ...(contest.assets.find(asset => asset.id === value.assetId)?.initialMemberIds ?? [])] }));
    await this.carryoverRoundSquads(tx, contest, round, previousRound, selection, playerSelectionPool, rules, now, actor, false);
  }
  private async lockRound(tx: Prisma.TransactionClient, contest: Contest, round: Round, now: Date, actor: string | null) {
    if (round.status !== 'OPEN') return;
    const administrators = await this.administratorManagers(tx, contest);
    const excludedEntries = contest.entries.filter(entry => administrators.has(entry.managerUserId) && entry.squads.some(squad => squad.roundId === round.id));
    const excludedEntryIds = excludedEntries.map(entry => entry.id);
    await tx.fantasySquad.updateMany({ where: { roundId: round.id, entryId: { notIn: excludedEntryIds } }, data: { lockedAt: now } });
    if (excludedEntryIds.length) await tx.fantasySquad.updateMany({ where: { roundId: round.id, entryId: { in: excludedEntryIds } },
      data: { lockedAt: null, points: 0, breakdown: [] } });
    await tx.fantasyRound.update({ where: { id: round.id }, data: { status: 'LOCKED', lockedAt: now } });
    round.status = 'LOCKED'; round.lockedAt = now;
    for (const entry of contest.entries) for (const squad of entry.squads.filter(item => item.roundId === round.id)) {
      squad.lockedAt = administrators.has(entry.managerUserId) ? null : now;
      if (!squad.lockedAt) { squad.points = 0; squad.breakdown = []; }
    }
    if (excludedEntries.length) await this.log(tx, contest, 'MANAGERS_EXCLUDED', actor, {
      roundId: round.id, checkpoint: 'LOCK', reason: 'Result administration privileges',
      entries: excludedEntries.map(entry => ({ entryId: entry.id, managerUserId: entry.managerUserId })),
    });
    await this.log(tx, contest, 'ROUND_LOCKED', actor, { roundId: round.id, deadlineAt: round.deadlineAt, lockedAt: now });
  }
  async contestAction(userId: string, id: string, dto: FantasyContestActionDto) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest, now) => {
      this.assertManagementVersion(contest, dto.expectedVersion);
      let next = contest.status;
      if (dto.action === 'OPEN' && contest.status === 'DRAFT') {
        const round = contest.rounds[0]; if (!round) throw new BadRequestException('Configure the first Fantasy round before opening the contest.');
        await this.openRound(tx, contest, round, now, userId); next = 'OPEN';
      } else if (dto.action === 'PAUSE' && contest.status === 'OPEN') next = 'PAUSED';
      else if (dto.action === 'RESUME' && contest.status === 'PAUSED') { this.requireStartedTournament(contest); next = 'OPEN'; }
      else if (dto.action === 'CANCEL' && !['COMPLETED', 'CANCELLED'].includes(contest.status)) { if (!dto.reason?.trim()) throw new BadRequestException('Provide a cancellation reason.'); next = 'CANCELLED'; }
      else if (dto.action === 'COMPLETE' && ['OPEN', 'PAUSED'].includes(contest.status)) {
        if (!contest.rounds.length || contest.rounds.some(round => round.status !== 'FINALIZED')) throw new ConflictException('Finalize every configured round before completing the contest.');
        next = 'COMPLETED';
      } else throw new ConflictException('This contest action is not available in its current state.');
      await tx.fantasyContest.update({ where: { id }, data: { status: next } });
      await this.log(tx, contest, `CONTEST_${dto.action}`, userId, { before: contest.status, after: next, reason: dto.reason ?? null });
      if (next === 'CANCELLED' || next === 'COMPLETED') this.invalidateBallonCache();
      return ok({ contestId: id });
    });
  }
  async roundAction(userId: string, id: string, roundId: string, dto: FantasyRoundActionDto) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest, now) => {
      this.assertManagementVersion(contest, dto.expectedVersion);
      const round = contest.rounds.find(item => item.id === roundId); if (!round) throw new NotFoundException('Fantasy round could not be found.');
      if (contest.status === 'CANCELLED' || contest.status === 'DRAFT' || (contest.status === 'COMPLETED' && dto.action !== 'RECALCULATE')) throw new ConflictException('This round action is not currently available.');
      if (dto.action === 'OPEN') { if (contest.status !== 'OPEN') throw new ConflictException('Resume the contest before opening a round.'); await this.openRound(tx, contest, round, now, userId); }
      else {
        if (round.status === 'OPEN' && round.deadlineAt <= now) await this.lockRound(tx, contest, round, now, userId);
        if (dto.action === 'LOCK') { if (round.status !== 'LOCKED') throw new ConflictException('A round can only lock once its published deadline has passed.'); }
        else if (dto.action === 'FINALIZE') {
          if (round.status !== 'LOCKED') throw new ConflictException('Lock the round before finalizing it.');
          if (!round.fixtures.length) throw new ConflictException('Attach official tournament fixtures to this round before finalizing.');
          const canonicalIds = new Set(this.scoringData(contest, round).canonical.map(fixture => fixture.id));
          if (round.fixtures.some(item => item.fixture.status !== 'CANCELLED' && !canonicalIds.has(item.fixtureId))) throw new ConflictException('Verify or cancel every assigned fixture and resolve open disputes before finalizing.');
          await tx.fantasyRound.update({ where: { id: roundId }, data: { status: 'FINALIZED', finalizedAt: now } });
          round.status = 'FINALIZED';
        } else if (!['LOCKED', 'FINALIZED'].includes(round.status)) throw new ConflictException('Only locked or finalized rounds can be recalculated.');
        await this.recalculate(tx, contest, round, now, userId);
        if (dto.action === 'FINALIZE') {
          const scored = contest.entries
            .map(entry => ({ entryId: entry.id, userId: entry.managerUserId, points: entry.squads.find(s => s.roundId === round.id)?.points ?? 0 }))
            .filter(row => row.points > 0);
          const roundRanks = computeFantasyRankMap(scored);
          const roundPodium = scored
            .map(row => ({ userId: row.userId, rank: roundRanks.get(row.entryId) ?? 999 }))
            .filter(row => row.rank <= 3);
          await awardFantasyPodiumCoins(tx, round.id, roundPodium);
        }
      }
      await this.log(tx, contest, `ROUND_${dto.action}`, userId, { roundId, reason: dto.reason ?? null });
      return ok({ roundId });
    });
  }
  async attachRoundFixtures(userId: string, id: string, roundId: string, dto: AttachFantasyRoundFixturesDto) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest, now) => {
      this.assertManagementVersion(contest, dto.expectedVersion);
      const round = contest.rounds.find(item => item.id === roundId);
      if (!round) throw new NotFoundException('Fantasy round could not be found.');
      if (!['OPEN', 'LOCKED'].includes(round.status) || ['COMPLETED', 'CANCELLED'].includes(contest.status)) throw new ConflictException('Fixtures can only be attached to an open or locked round.');
      if (!dto.fixtureIds.length || dto.fixtureIds.length > 500 || new Set(dto.fixtureIds).size !== dto.fixtureIds.length) throw new BadRequestException('Choose distinct tournament fixtures.');
      const alreadyInRound = new Set(round.fixtures.map(f => f.fixtureId));
      const newFixtureIds = dto.fixtureIds.filter(fid => !alreadyInRound.has(fid));
      if (!newFixtureIds.length) throw new BadRequestException('All selected fixtures are already assigned to this round.');
      const occupied = contest.rounds.filter(item => item.id !== roundId).flatMap(item => item.fixtures.map(f => f.fixtureId));
      if (newFixtureIds.some(fid => occupied.includes(fid))) throw new BadRequestException('A fixture can score in only one Fantasy round.');
      const fixtures = await tx.fixture.findMany({ where: { id: { in: newFixtureIds }, tournamentId: contest.tournamentId }, include: fixtureInclude });
      if (fixtures.length !== newFixtureIds.length) throw new BadRequestException('Every fixture must belong to this tournament.');
      if (fixtures.some(f => !f.publishedAt || f.status === 'CANCELLED')) throw new ConflictException('Publish selected fixtures and exclude cancelled ones before attaching.');
      if (round.status === 'OPEN' && fixtures.some(f => ['LIVE', 'COMPLETED'].includes(f.status) || Boolean(f.match?.confirmedResultSubmissionId))) {
        throw new ConflictException('Cannot attach already live or completed fixtures to an open selection round.');
      }
      if (fixtures.some(f => !f.homeRegistrationId || !f.awayRegistrationId || f.homeRegistrationId === f.awayRegistrationId)) throw new BadRequestException('Resolve both registrations in every fixture.');
      const existingAndNew = [...round.fixtures.map(item => item.fixture), ...fixtures];
      if (new Set(existingAndNew.map(f => fixturePairKey(f, contest.tournament.competitionFormat, contest.tournament.legType))).size !== existingAndNew.length) throw new BadRequestException('Remove duplicate logical fixtures.');
      await tx.fantasyRoundFixture.createMany({ data: fixtures.map(f => ({ contestId: contest.id, roundId, fixtureId: f.id, homeRegistrationId: f.homeRegistrationId, awayRegistrationId: f.awayRegistrationId })), skipDuplicates: true });
      await this.log(tx, contest, 'ROUND_FIXTURES_ATTACHED', userId, { roundId, fixtureIds: newFixtureIds });
      if (['OPEN', 'LOCKED'].includes(round.status)) {
        const fresh = await this.load(tx, contest.id);
        await this.recalculate(tx, fresh, fresh.rounds.find(item => item.id === roundId)!, now, userId);
      }
      return ok({ roundId, attachedCount: fixtures.length });
    });
  }

  private canonicalPlayerPositions(contest: Contest): Record<string, FantasyPosition> {
    const ordered = [...contest.rounds].filter(r => r.valuations.length > 0).sort((a, b) => a.number - b.number);
    const roles: Record<string, FantasyPosition> = {};
    for (const rnd of ordered) {
      for (const val of rnd.valuations) {
        for (const snap of playerSnapshotsFrom(val.stats)) {
          if (snap.position && !roles[snap.userId]) roles[snap.userId] = snap.position;
        }
      }
    }
    return roles;
  }

  private ownedPurchasePrices(entry: Contest['entries'][number] | undefined, rounds: Contest['rounds'], roundNumber: number): Map<string, number> {
    const out = new Map<string, number>();
    if (!entry) return out;
    const roundNumById = new Map(rounds.map(r => [r.id, r.number]));
    const ordered = entry.squads
      .map(squad => ({ squad, num: roundNumById.get(squad.roundId) ?? Infinity }))
      .filter(item => item.num < roundNumber)
      .sort((a, b) => a.num - b.num);
    for (const { squad } of ordered) {
      const picks = picksFrom(squad.picks);
      const currentIds = new Set(picks.map(p => p.assetId));
      for (const existingId of out.keys()) {
        if (!currentIds.has(existingId)) out.delete(existingId);
      }
      for (const pick of picks) {
        if (!out.has(pick.assetId)) out.set(pick.assetId, pick.price);
      }
    }
    return out;
  }

  private buildPlayerSnapshots(
    memberIds: string[],
    histories: Map<string, HistoryGame[]>,
    previousSnapshots: PlayerValuationSnapshot[],
    overrides: Record<string, FantasyPosition> | undefined,
    available: boolean,
  ): PlayerValuationSnapshot[] {
    const raw = memberIds.map(pid => {
      const val = valuePlayer(histories.get(`player:${pid}`) ?? [], previousSnapshots.find(p => p.userId === pid)?.price);
      return { userId: pid, price: val.price, rating: val.rating, provisional: val.provisional, available, stats: val.stats };
    });
    const priorRoles = Object.fromEntries(previousSnapshots.filter(p => p.position).map(p => [p.userId, p.position!]));
    const stableOverrides = { ...priorRoles, ...overrides };
    const posMap = assignClubPositions(raw, Object.keys(stableOverrides).length ? stableOverrides : undefined);
    return raw.map(item => ({ ...item, position: posMap.get(item.userId) ?? 'MID' }));
  }

  private async syncPlayersForOpenAndDraft(tx: Prisma.TransactionClient, contest: Contest, rules: FantasyRules) {
    await this.initializeAssets(tx, contest);
    const fresh = await this.load(tx, contest.id);
    const histories = await this.history(tx, fresh);
    const canonicalRoles = this.canonicalPlayerPositions(fresh);
    const mergedOverrides = { ...canonicalRoles, ...rules.playerPositions };
    const latestClosed = [...fresh.rounds].reverse().find(r => ['LOCKED', 'FINALIZED'].includes(r.status));
    const poolByRound = new Map<string, Array<{ valId: string; assetId: string; stats: Record<string, unknown>; snapshots: PlayerValuationSnapshot[]; memberIds: string[]; available: boolean }>>();
    for (const asset of fresh.assets) {
      const memberIds = asset.registration.members.map(m => m.userId);
      const validRoster = fresh.tournament.mode === 'SOLO' ? memberIds.length === 1 : fresh.tournament.mode === 'DUO' ? memberIds.length === 2 : memberIds.length === fresh.tournament.teamSize;
      const baseAvailable = asset.registration.status === 'APPROVED' && validRoster;
      const prevPlayers = latestClosed ? playerSnapshotsFrom(latestClosed.valuations.find(v => v.assetId === asset.id)?.stats) : [];
      const snapshots = this.buildPlayerSnapshots(memberIds, histories, prevPlayers, Object.keys(mergedOverrides).length ? mergedOverrides : undefined, baseAvailable);
      await tx.fantasyAsset.update({ where: { id: asset.id }, data: { stats: json({ ...record(asset.stats), players: snapshots }) } });
      for (const round of fresh.rounds.filter(r => r.status === 'OPEN')) {
        const val = round.valuations.find(v => v.assetId === asset.id);
        if (!val) continue;
        const participants = round.fixtures.length ? new Set(round.fixtures.flatMap(f => [f.homeRegistrationId, f.awayRegistrationId])) : null;
        const available = baseAvailable && (!participants || participants.has(asset.registrationId));
        const list = poolByRound.get(round.id) ?? [];
        list.push({ valId: val.id, assetId: asset.id, stats: record(val.stats), snapshots: snapshots.map(s => ({ ...s, available })), memberIds, available });
        poolByRound.set(round.id, list);
      }
    }
    for (const round of fresh.rounds.filter(r => r.status === 'OPEN')) {
      const entries = poolByRound.get(round.id) ?? [];
      const availablePlayers = entries.flatMap(e => e.snapshots.filter(s => s.available).map(s => ({ id: s.userId, price: s.price, rating: s.rating })));
      const calibrated = calibratePlayerPrices(availablePlayers, fresh.budget, round.squadSize);
      const priceByUserId = new Map(calibrated.map(p => [p.id, p.price]));
      for (const entry of entries) {
        const nextSnaps = entry.snapshots.map(s => ({ ...s, price: priceByUserId.get(s.userId) ?? s.price }));
        await tx.fantasyValuation.update({
          where: { id: entry.valId },
          data: { available: entry.available, memberIds: entry.memberIds, stats: json({ ...entry.stats, players: nextSnaps }) },
        });
      }
    }
    return fresh.assets.reduce((sum, a) => sum + a.registration.members.length, 0);
  }

  async enablePlayersMode(userId: string, id: string) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest) => {
      if (['COMPLETED', 'CANCELLED'].includes(contest.status)) throw new ConflictException('Cannot switch selection mode after a contest closes.');
      if (contest.rounds.some(round => ['LOCKED', 'FINALIZED'].includes(round.status))) throw new ConflictException('Cannot switch selection mode after a round has locked or finalized.');
      const current = resolveFantasyRules(contest.rules);
      if (current.selectionMode === 'PLAYERS') throw new ConflictException('This contest is already using Individual Player Picks.');
      const resetEntries = contest.entries.length;
      if (resetEntries) await tx.fantasyEntry.deleteMany({ where: { contestId: id } });
      const nextRules: FantasyRules = {
        ...current,
        selectionMode: 'PLAYERS',
        enforcePositions: current.enforcePositions === true,
        maxPlayersPerClub: current.maxPlayersPerClub ?? 2,
      };
      await tx.fantasyContest.update({ where: { id }, data: { rules: json(nextRules) } });
      contest.rules = json(nextRules) as never;
      const playerCount = await this.syncPlayersForOpenAndDraft(tx, contest, nextRules);
      await this.log(tx, contest, 'PLAYERS_MODE_ENABLED', userId, { rules: nextRules, playerCount, resetEntries });
      return ok({ contestId: id, selectionMode: 'PLAYERS', playerCount, resetEntries });
    });
  }

  async updateLiveRules(userId: string, id: string, dto: UpdateFantasyLiveRulesDto) {
    await this.access(userId, id, true);
    const result = await this.locked(id, async (tx, contest) => {
      if (['COMPLETED', 'CANCELLED'].includes(contest.status)) throw new ConflictException('Cannot change contest rules after a contest closes.');
      const hasLockedRound = contest.rounds.some(round => ['LOCKED', 'FINALIZED'].includes(round.status));
      const current = resolveFantasyRules(contest.rules);
      if (dto.transferCadence !== undefined && dto.transferCadence !== current.transferCadence && hasLockedRound) {
        throw new ConflictException('Transfer cadence stays frozen once a round has locked or finalized.');
      }
      if (dto.maxPlayersPerClub !== undefined && dto.maxPlayersPerClub !== current.maxPlayersPerClub && hasLockedRound) {
        throw new ConflictException('Club selection limit stays frozen once a round has locked or finalized.');
      }
      if (dto.weeklyWindowMode !== undefined && dto.weeklyWindowMode !== current.weeklyWindowMode && hasLockedRound) {
        throw new ConflictException('Weekly transfer window mode stays frozen once a round has locked or finalized.');
      }
      if (dto.enforcePositions === true && contest.tournament.mode === 'SOLO') {
        throw new BadRequestException('Formation positions are only available for Duo and Team contests.');
      }
      const enablingFormations = current.selectionMode === 'PLAYERS' && dto.enforcePositions === true && current.enforcePositions !== true;
      let nonFormationSquadCount = 0;
      if (enablingFormations) {
        for (const round of contest.rounds.filter(item => item.status === 'OPEN')) {
          const formation = squadFormation(round.squadSize);
          const posByUser = new Map<string, FantasyPosition>();
          for (const val of round.valuations ?? []) {
            for (const snap of playerSnapshotsFrom(val.stats)) {
              if (snap.position) posByUser.set(snap.userId, snap.position);
            }
          }
          for (const entry of contest.entries ?? []) {
            const squad = entry.squads?.find(item => item.roundId === round.id);
            if (!squad) continue;
            const counts: Record<FantasyPosition, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
            for (const pick of picksFrom(squad.picks)) {
              const pos = posByUser.get(pick.assetId);
              if (pos) counts[pos] += 1;
            }
            const fits = (Object.keys(formation) as FantasyPosition[]).every(pos => counts[pos] >= formation[pos].min && counts[pos] <= formation[pos].max);
            if (!fits) nonFormationSquadCount += 1;
          }
        }
      }
      const warning = nonFormationSquadCount > 0
        ? `${nonFormationSquadCount} saved squad(s) in the open round do not match GK / DEF / MID / FWD limits yet; managers will be prompted to adjust them on their next save.`
        : null;
      const nextRules: FantasyRules = {
        ...current,
        ...(dto.transferCadence !== undefined ? { transferCadence: dto.transferCadence } : {}),
        ...(dto.allowAdminParticipation !== undefined ? { allowAdminParticipation: dto.allowAdminParticipation } : {}),
        ...(dto.allowLateJoin !== undefined ? { allowLateJoin: dto.allowLateJoin } : {}),
        ...(dto.allowPreFixtureRounds !== undefined ? { allowPreFixtureRounds: dto.allowPreFixtureRounds } : {}),
        ...(dto.autoCreateRounds !== undefined ? { autoCreateRounds: dto.autoCreateRounds } : {}),
        ...(dto.weeklyWindowMode !== undefined ? { weeklyWindowMode: dto.weeklyWindowMode } : {}),
        ...(dto.enforcePositions !== undefined ? { enforcePositions: current.selectionMode === 'PLAYERS' && contest.tournament.mode !== 'SOLO' ? dto.enforcePositions : false } : {}),
        ...(dto.maxPlayersPerClub !== undefined ? { maxPlayersPerClub: current.selectionMode === 'PLAYERS' ? dto.maxPlayersPerClub : 0 } : {}),
      };
      await tx.fantasyContest.update({ where: { id }, data: { rules: json(nextRules) } });
      await this.log(tx, contest, 'LIVE_RULES_UPDATED', userId, { before: current, after: nextRules, nonFormationSquadCount });
      return ok({ contestId: id, rules: nextRules, nonFormationSquadCount, warning });
    });
    if (dto.autoCreateRounds !== undefined || dto.allowPreFixtureRounds !== undefined) {
      this.lastReconcileAt.delete(id);
      await this.reconcile(id);
    }
    return result;
  }

  async refreshPlayers(userId: string, id: string) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest) => {
      if (['COMPLETED', 'CANCELLED'].includes(contest.status)) throw new ConflictException('Cannot refresh market values after a contest closes.');
      if (contest.rounds.some(round => ['LOCKED', 'FINALIZED'].includes(round.status))) throw new ConflictException('Player prices and roles stay frozen once a round has locked or finalized.');
      const rules = resolveFantasyRules(contest.rules);
      if (rules.selectionMode !== 'PLAYERS') throw new BadRequestException('Enable Player Picks mode before refreshing individual player values.');
      const playerCount = await this.syncPlayersForOpenAndDraft(tx, contest, rules);
      await this.log(tx, contest, 'PLAYER_MARKET_REFRESHED', userId, { playerCount });
      return ok({ contestId: id, playerCount });
    });
  }

  async updatePlayerPositions(userId: string, id: string, dto: UpdateFantasyPlayerPositionsDto) {
    await this.access(userId, id, true);
    return this.locked(id, async (tx, contest) => {
      if (['COMPLETED', 'CANCELLED'].includes(contest.status)) throw new ConflictException('Cannot change player roles after a contest closes.');
      if (contest.rounds.some(round => ['LOCKED', 'FINALIZED'].includes(round.status))) throw new ConflictException('Player roles stay frozen once a round has locked or finalized.');
      const current = resolveFantasyRules(contest.rules);
      if (current.selectionMode !== 'PLAYERS') throw new ConflictException('Enable Player Picks mode before updating individual player roles.');
      if (contest.tournament.mode === 'SOLO') throw new BadRequestException('Formation positions are only available for Duo and Team contests.');
      const allowedUsers = new Set(contest.assets.flatMap(asset => asset.registration.members.map(member => member.userId)));
      const nextEntries = new Map<string, FantasyPosition>(Object.entries(current.playerPositions ?? {}));
      let updated = 0;
      for (const item of dto.assignments) {
        if (allowedUsers.has(item.userId)) { nextEntries.set(item.userId, item.position); updated += 1; }
      }
      const nextMap = Object.fromEntries(nextEntries) as Record<string, FantasyPosition>;
      const nextRules: FantasyRules = { ...current, enforcePositions: true, playerPositions: nextMap };
      await tx.fantasyContest.update({ where: { id }, data: { rules: json(nextRules) } });
      contest.rules = json(nextRules) as never;
      const playerCount = await this.syncPlayersForOpenAndDraft(tx, contest, nextRules);
      await this.log(tx, contest, 'PLAYER_POSITIONS_UPDATED', userId, { updated, requested: dto.assignments.length, playerCount });
      return ok({ contestId: id, updated });
    });
  }

  private async prepareSquad(tx: Prisma.TransactionClient, contest: Contest, userId: string, dto: SaveFantasySquadDto, now: Date) {
    this.requireStartedTournament(contest);
    const round = contest.rounds.find(item => item.id === dto.roundId);
    if (contest.status !== 'OPEN' || !round || round.status !== 'OPEN' || round.deadlineAt <= now) throw new ConflictException('The published selection deadline has passed or selections are closed.');
    if (!Number.isInteger(dto.expectedRevision) || dto.expectedRevision < 0) throw new BadRequestException('Supply the current squad revision (0 for a new squad).');
    const contestRules = resolveFantasyRules(contest.rules);
    if (contestRules.allowAdminParticipation !== true && await this.adminParticipant(userId, contest.tournamentId)) throw new ForbiddenException('Result and contest administrators cannot enter a contest they administer.');
    const entry = contest.entries.find(item => item.managerUserId === userId);
    if (contestRules.allowLateJoin !== true && !entry && contest.rounds.some(item => ['LOCKED', 'FINALIZED'].includes(item.status))) throw new ConflictException('New managers must join before the first round deadline.');
    const current = entry?.squads.find(item => item.roundId === round.id);
    const previous = this.latestPriorSquad(entry, contest.rounds, round.number);
    const hasStartedFixture = await this.hasStartedFixtureInRound(tx, round, now);
    const extendedDeadlineAllowed = hasStartedFixture ? await this.hasActiveDeadlineExtension(tx, contest.id, round) : false;
    if (hasStartedFixture && !extendedDeadlineAllowed) throw new ConflictException('A round fixture has started or received a result; selections cannot change.');
    const selectionNameById = new Map<string, string>();
    const canonicalRoles = this.canonicalPlayerPositions(contest);
    const selection: Array<{ id: string; price: number; available: boolean; memberIds: string[]; position?: FantasyPosition; registrationId?: string; clubName?: string | null }> = contestRules.selectionMode === 'PLAYERS'
      ? round.valuations.flatMap(value => {
          const asset = contest.assets.find(item => item.id === value.assetId)!;
          const snapshots = playerSnapshotsFrom(value.stats);
          const posMap = assignClubPositions(asset.registration.members.map(m => {
            const sn = snapshots.find(item => item.userId === m.userId);
            const fallback = valuePlayer([]);
            return { userId: m.userId, price: sn?.price ?? fallback.price, stats: (sn?.stats ?? fallback.stats) as ReturnType<typeof valueAsset>['stats'] };
          }), contestRules.playerPositions);
          return asset.registration.members.map(member => {
            const snap = snapshots.find(item => item.userId === member.userId);
            selectionNameById.set(member.userId, nameOf(member.user));
            return {
              id: member.userId,
              price: snap?.price ?? value.price,
              available: value.available && (snap ? snap.available : true) && asset.registration.status === 'APPROVED' && value.memberIds.includes(member.userId),
              memberIds: [member.userId],
              position: contestRules.playerPositions?.[member.userId] ?? canonicalRoles[member.userId] ?? snap?.position ?? posMap.get(member.userId) ?? 'MID',
              registrationId: asset.registrationId,
              clubName: asset.name,
            };
          });
        })
      : round.valuations.map(value => {
          const asset = contest.assets.find(item => item.id === value.assetId)!;
          selectionNameById.set(value.assetId, asset.name);
          const currentMembers = asset.registration.members.map(member => member.userId);
          return { id: value.assetId, price: value.price, available: value.available && asset.registration.status === 'APPROVED' &&
            [...value.memberIds].sort().join(',') === [...currentMembers].sort().join(','),
            memberIds: [...new Set([...value.memberIds, ...asset.initialMemberIds, ...currentMembers])] };
        });
    const feasible = selection.filter(item => item.available && !item.memberIds.includes(userId)).sort((a, b) => a.price - b.price);
    const rawFormation = contestRules.selectionMode === 'PLAYERS' && contestRules.enforcePositions === true ? squadFormation(round.squadSize) : undefined;
    const rawClubCap = contestRules.selectionMode === 'PLAYERS' ? (contestRules.maxPlayersPerClub ?? 2) : 0;
    const jointMinCost = rawFormation && rawClubCap > 0
      ? minConstrainedSquadCost(feasible, round.squadSize, rawFormation, rawClubCap)
      : null;
    const jointOk = jointMinCost !== null;
    const useFormation = rawFormation && (jointOk || minFormationCost(feasible, round.squadSize, rawFormation) !== null) ? rawFormation : undefined;
    const clubCapMin = rawClubCap > 0 ? minClubCapCost(feasible, round.squadSize, rawClubCap) : null;
    const useClubCap = rawClubCap > 0 && (jointOk || (!useFormation && clubCapMin !== null)) ? rawClubCap : undefined;
    const minBudget = jointMinCost === MIN_COST_INDETERMINATE
      ? (() => {
          const formMin = rawFormation ? minFormationCost(feasible, round.squadSize, rawFormation) : null;
          return formMin !== null && clubCapMin !== null ? Math.max(formMin, clubCapMin) : null;
        })()
      : jointMinCost !== null
        ? jointMinCost
        : useFormation
          ? minFormationCost(feasible, round.squadSize, useFormation)
          : useClubCap
            ? clubCapMin
            : (feasible.length >= round.squadSize ? feasible.slice(0, round.squadSize).reduce((sum, item) => sum + item.price, 0) : null);
    if (minBudget === null || minBudget > contest.budget) throw new BadRequestException('A valid squad excluding your own registration cannot be built for this round.');
    const ownedPrices = this.ownedPurchasePrices(entry, contest.rounds, round.number);
    const effectiveSelection = selection.map(item => ownedPrices.has(item.id) ? { ...item, price: Math.min(item.price, ownedPrices.get(item.id)!) } : item);
    const budgetUsed = validateSelection(dto.assetIds, dto.captainAssetId, dto.viceCaptainAssetId, round.squadSize, contest.budget, effectiveSelection, userId, useFormation, useClubCap);
    const isBaselineUnavailable = (id: string) => {
      const found = selection.find(item => item.id === id);
      return !found || !found.available || found.memberIds.includes(userId);
    };
    const unavailableBaselineIds = new Set(picksFrom(previous?.picks ?? current?.picks).map(p => p.assetId).filter(isBaselineUnavailable));
    const window = this.transferWindowOf(contest, round, entry, unavailableBaselineIds, now);
    const lockedBaseline = picksFrom(previous?.picks);
    if (!window.allowed && previous && lockedBaseline.length) {
      const removed = lockedBaseline.filter(p => !dto.assetIds.includes(p.assetId)).map(p => p.assetId);
      const added = dto.assetIds.filter(id => !lockedBaseline.some(p => p.assetId === id));
      const allRemovedUnavailable = removed.every(isBaselineUnavailable);
      const healthyKept = lockedBaseline.filter(p => !isBaselineUnavailable(p.assetId));
      const healthyKeptCost = healthyKept.reduce((sum, p) => sum + (effectiveSelection.find(item => item.id === p.assetId)?.price ?? p.price), 0);
      const candidateReplacements = effectiveSelection
        .filter(item => item.available && !item.memberIds.includes(userId) && !healthyKept.some(p => p.assetId === item.id))
        .sort((a, b) => a.price - b.price);
      const neededSlots = Math.max(0, round.squadSize - healthyKept.length);
      const cheapestConstraintCost = neededSlots > 0 && (useFormation || useClubCap)
        ? (() => {
            if (useFormation) {
              const keptPos: Record<FantasyPosition, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
              for (const p of healthyKept) {
                const pos = selection.find(item => item.id === p.assetId)?.position;
                if (pos) keptPos[pos] += 1;
              }
              if ((Object.keys(useFormation) as FantasyPosition[]).some(pos => keptPos[pos] > useFormation[pos].max)) return null;
            }
            if (useClubCap) {
              const keptClubs = new Map<string, number>();
              for (const p of healthyKept) {
                const reg = selection.find(item => item.id === p.assetId)?.registrationId;
                if (reg) keptClubs.set(reg, (keptClubs.get(reg) ?? 0) + 1);
              }
              if ([...keptClubs.values()].some(c => c > useClubCap)) return null;
            }
            const combined = [
              ...healthyKept.map(p => ({
                price: 0,
                available: true,
                position: selection.find(item => item.id === p.assetId)?.position,
                registrationId: selection.find(item => item.id === p.assetId)?.registrationId,
              })),
              ...candidateReplacements.map(item => ({
                price: item.price,
                available: true,
                position: item.position,
                registrationId: item.registrationId,
              })),
            ];
            const cost = minConstrainedSquadCost(combined, round.squadSize, useFormation, useClubCap);
            return typeof cost === 'number' ? cost : cost === MIN_COST_INDETERMINATE ? MIN_COST_INDETERMINATE : null;
          })()
        : (candidateReplacements.length >= neededSlots ? candidateReplacements.slice(0, neededSlots).reduce((sum, item) => sum + item.price, 0) : null);
      const needsBudgetRelief = unavailableBaselineIds.size > 0 && (
        cheapestConstraintCost === null ||
        (typeof cheapestConstraintCost === 'number' && healthyKeptCost + cheapestConstraintCost > contest.budget)
      );
      const captainStillAvailable = Boolean(!isBaselineUnavailable(previous.captainAssetId) && dto.assetIds.includes(previous.captainAssetId));
      const viceStillAvailable = Boolean(!isBaselineUnavailable(previous.viceCaptainAssetId) && dto.assetIds.includes(previous.viceCaptainAssetId));
      const vicePromotedToCaptain = !captainStillAvailable && viceStillAvailable && dto.captainAssetId === previous.viceCaptainAssetId;
      const illegalArmband =
        (captainStillAvailable && dto.captainAssetId !== previous.captainAssetId) ||
        (viceStillAvailable && !vicePromotedToCaptain && dto.viceCaptainAssetId !== previous.viceCaptainAssetId);
      const sizeDeltaOk = added.length - removed.length === round.squadSize - lockedBaseline.length;
      if (illegalArmband || (!needsBudgetRelief && (!allRemovedUnavailable || !sizeDeltaOk))) throw new ConflictException(window.reason!);
    }
    const baseline = picksFrom(current?.picks ?? previous?.picks);
    const outgoingAssetIds = baseline.filter(pick => !dto.assetIds.includes(pick.assetId)).map(pick => pick.assetId);
    const incomingAssetIds = dto.assetIds.filter(id => !baseline.some(pick => pick.assetId === id));
    // Measure transfer cost as the NET change against the prior round's locked squad so
    // swapping A->B and changing your mind back B->A before deadline never double-charges.
    let transfersUsed = 0;
    if (round.number > 1 && previous && lockedBaseline.length) {
      const netOut = lockedBaseline.filter(pick => !dto.assetIds.includes(pick.assetId)).map(pick => pick.assetId);
      const netIn = dto.assetIds.filter(id => !lockedBaseline.some(pick => pick.assetId === id));
      const unavailableNetOut = netOut.filter(id => !selection.find(item => item.id === id)?.available).length;
      transfersUsed = Math.max(0, Math.min(netIn.length, netOut.length) - unavailableNetOut);
    }
    const penalty = Math.max(0, transfersUsed - contest.freeTransfers) * contest.transferPenalty * 100;
    const same = Boolean(current && baseline.length === dto.assetIds.length && baseline.every(pick => dto.assetIds.includes(pick.assetId)) &&
      current.captainAssetId === dto.captainAssetId && current.viceCaptainAssetId === dto.viceCaptainAssetId && entry?.name === dto.name.trim());
    if (!same && (current?.revision ?? 0) !== dto.expectedRevision) throw new ConflictException('Your squad changed in another session. Refresh it before saving.');
    return { round, entry, current, same, budgetUsed, transfersUsed, penalty, outgoingAssetIds, incomingAssetIds, picks: dto.assetIds.map(id =>
      ({ assetId: id, name: selectionNameById.get(id)!, price: effectiveSelection.find(item => item.id === id)!.price })) };
  }
  async previewSquad(userId: string, id: string, dto: SaveFantasySquadDto) {
    await this.access(userId, id);
    return this.locked(id, async (tx, contest, now) => {
      const plan = await this.prepareSquad(tx, contest, userId, dto, now);
      return ok({ budgetUsed: plan.budgetUsed, transfersUsed: plan.transfersUsed,
        freeTransfersRemaining: Math.max(0, contest.freeTransfers - plan.transfersUsed), transferPenalty: plan.penalty / 100,
        outgoingAssetIds: plan.outgoingAssetIds, incomingAssetIds: plan.incomingAssetIds });
    });
  }
  async saveSquad(userId: string, id: string, dto: SaveFantasySquadDto) {
    await this.access(userId, id);
    return this.locked(id, async (tx, contest, now) => {
      const plan = await this.prepareSquad(tx, contest, userId, dto, now);
      if (plan.same) return ok({ squad: this.squadView(plan.current!, plan.entry!.name, contest) });
      const [{ checkedAt }] = await tx.$queryRaw<Array<{ checkedAt: Date }>>`SELECT clock_timestamp() AS "checkedAt"`;
      if (plan.round.deadlineAt <= checkedAt) throw new ConflictException('The published selection deadline has passed.');
      const name = dto.name.trim(); if (name.length < 2 || name.length > 60) throw new BadRequestException('Use a squad name between 2 and 60 characters.');
      const entry = plan.entry ? await tx.fantasyEntry.update({ where: { id: plan.entry.id }, data: { name } }) :
        await tx.fantasyEntry.create({ data: { contestId: id, managerUserId: userId, name } });
      let scoredPoints = -plan.penalty;
      let scoredBreakdown: Prisma.InputJsonValue = [];
      if (plan.round.fixtures.length > 0) {
        const scoring = this.scoringData(contest, plan.round);
        if (scoring.canonical.length > 0 || scoring.live.length > 0) {
          const liveScore = scoreSquad(plan.picks, dto.captainAssetId, dto.viceCaptainAssetId, scoring.assets, scoring.opportunities,
            scoring.canonical, contest.tournament.mode, plan.penalty, resolveFantasyRules(contest.rules), scoring.live);
          scoredPoints = liveScore.points;
          scoredBreakdown = json(liveScore.breakdown);
        }
      }
      const data = { picks: json(plan.picks), captainAssetId: dto.captainAssetId, viceCaptainAssetId: dto.viceCaptainAssetId,
        budgetUsed: plan.budgetUsed, transfersUsed: plan.transfersUsed, transferPenaltyPoints: plan.penalty, points: scoredPoints, breakdown: scoredBreakdown };
      const squad = plan.current ? await tx.fantasySquad.update({ where: { id: plan.current.id }, data: { ...data, revision: { increment: 1 } } }) :
        await tx.fantasySquad.create({ data: { ...data, entryId: entry.id, roundId: plan.round.id } });
      if (plan.outgoingAssetIds.length || plan.incomingAssetIds.length) await tx.fantasyTransfer.create({ data: { entryId: entry.id, roundId: plan.round.id,
        outgoingAssetIds: plan.outgoingAssetIds, incomingAssetIds: plan.incomingAssetIds, penaltyPoints: plan.penalty - (plan.current?.transferPenaltyPoints ?? 0) } });
      await this.log(tx, contest, 'SQUAD_SAVED', userId, { roundId: plan.round.id, entryId: entry.id, revision: squad.revision, budgetUsed: plan.budgetUsed,
        outgoingAssetIds: plan.outgoingAssetIds, incomingAssetIds: plan.incomingAssetIds, transferPenalty: plan.penalty / 100 });
      return ok({ squad: this.squadView(squad, name, contest) });
    });
  }
  async audit(userId: string, id: string) {
    await this.access(userId, id, true);
    const events = await this.prisma.auditLog.findMany({ where: { targetType: 'FantasyContest', targetId: id }, orderBy: { createdAt: 'desc' }, take: 200,
      select: { id: true, action: true, createdAt: true, metadata: true, actor: { select: { fullName: true } } } });
    return ok({ events: events.map(event => ({ id: event.id, action: event.action, actorName: event.actor?.fullName ?? 'Automatic reconciliation',
      createdAt: event.createdAt.toISOString(), metadata: event.metadata })) });
  }
}
