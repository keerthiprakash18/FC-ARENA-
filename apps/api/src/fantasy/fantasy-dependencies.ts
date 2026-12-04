import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

export const FANTASY_FIXTURE_RESET_BLOCKER = 'Arena Fantasy uses these fixtures. Cancel the Fantasy contest before resetting fixtures to preserve its history.';
const inactive = ['DRAFT', 'CANCELLED'] as const;

// Existing organizer actions also run before the optional Fantasy migration.
// The flag alone is insufficient: disabling it must not bypass existing FKs.
async function available(tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<Array<{ available: boolean }>>`SELECT
    to_regclass('public.fantasy_contests') IS NOT NULL AND
    to_regclass('public.fantasy_rounds') IS NOT NULL AND
    to_regclass('public.fantasy_round_fixtures') IS NOT NULL AND
    to_regclass('public.fantasy_assets') IS NOT NULL AND
    to_regclass('public.fantasy_valuations') IS NOT NULL AND
    to_regclass('public.fantasy_entries') IS NOT NULL AND
    to_regclass('public.fantasy_squads') IS NOT NULL AND
    to_regclass('public.fantasy_transfers') IS NOT NULL AS available`;
  return rows[0]?.available === true;
}

async function lockContest(tx: Prisma.TransactionClient, tournamentId: string) {
  await tx.$queryRaw`SELECT id FROM fantasy_contests WHERE "tournamentId" = ${tournamentId}::uuid ORDER BY id FOR UPDATE`;
}

export async function fantasyFixtureDependencies(tx: Prisma.TransactionClient, tournamentId: string, lock = false, fixtureIds?: string[]) {
  if (fixtureIds && !fixtureIds.length) return [];
  if (!await available(tx)) return [];
  if (lock) await lockContest(tx, tournamentId);
  return tx.fantasyRoundFixture.findMany({ where: { fixture: { tournamentId }, ...(fixtureIds ? { fixtureId: { in: fixtureIds } } : {}) }, select: {
    id: true, contestId: true, roundId: true, fixtureId: true, homeRegistrationId: true, awayRegistrationId: true,
    round: { select: { contest: { select: { status: true } } } },
  } });
}
type FixtureDependencies = Awaited<ReturnType<typeof fantasyFixtureDependencies>>;

export function fantasyBlocksFixtureReset(dependencies: FixtureDependencies) {
  return dependencies.some(item => !inactive.some(status => status === item.round.contest.status));
}

export async function removeInactiveFantasyFixtureDependencies(tx: Prisma.TransactionClient,
  tournamentId: string, actorUserId: string, dependencies: FixtureDependencies,
  operation: string = 'TOURNAMENT_FIXTURE_RESET') {
  if (!dependencies.length) return;
  if (fantasyBlocksFixtureReset(dependencies)) throw new ConflictException(FANTASY_FIXTURE_RESET_BLOCKER);
  const removed = await tx.fantasyRoundFixture.deleteMany({ where: {
    id: { in: dependencies.map(item => item.id) }, round: { contest: { status: { in: [...inactive] } } },
  } });
  if (removed.count !== dependencies.length) throw new ConflictException(FANTASY_FIXTURE_RESET_BLOCKER);
  for (const contestId of new Set(dependencies.map(item => item.contestId))) {
    await tx.auditLog.create({ data: { actorUserId, action: 'FANTASY_FIXTURE_ASSOCIATIONS_REMOVED',
      targetType: 'FantasyContest', targetId: contestId, scopeType: 'TOURNAMENT', scopeId: tournamentId,
      metadata: { operation, associations: dependencies.filter(item => item.contestId === contestId)
        .map(({ id, roundId, fixtureId, homeRegistrationId, awayRegistrationId }) => ({ id, roundId, fixtureId, homeRegistrationId, awayRegistrationId })) },
    } });
  }
}

/** Apply only after the caller's original official-match/activity guards pass. */
export async function prepareFantasyFixtureRemoval(tx: Prisma.TransactionClient,
  tournamentId: string, actorUserId: string, fixtureIds: string[], operation: string) {
  const dependencies = await fantasyFixtureDependencies(tx, tournamentId, true, fixtureIds);
  await removeInactiveFantasyFixtureDependencies(tx, tournamentId, actorUserId, dependencies, operation);
}

/** The existing confirmed whole-tournament delete includes its Fantasy subtree. */
export async function removeTournamentFantasyDependencies(tx: Prisma.TransactionClient,
  tournamentId: string, actorUserId: string) {
  if (!await available(tx)) return;
  await lockContest(tx, tournamentId);
  const contests = await tx.fantasyContest.findMany({ where: { tournamentId }, select: { id: true } });
  if (!contests.length) return;
  await tx.auditLog.create({ data: { actorUserId, action: 'FANTASY_REMOVED_WITH_TOURNAMENT',
    targetType: 'Tournament', targetId: tournamentId, scopeType: 'TOURNAMENT', scopeId: tournamentId,
    metadata: { operation: 'CONFIRMED_TOURNAMENT_DELETE', contestIds: contests.map(contest => contest.id) } } });
  await tx.fantasyContest.deleteMany({ where: { tournamentId } });
}

export async function removeDraftFantasyEntryDependencies(tx: Prisma.TransactionClient,
  tournamentId: string, registrationId: string, actorUserId: string) {
  if (!await available(tx)) return;
  await lockContest(tx, tournamentId);
  const assets = await tx.fantasyAsset.findMany({ where: { registrationId }, select: {
    id: true, contestId: true, _count: { select: { valuations: true } },
    contest: { select: { status: true, rounds: { select: { _count: { select: { squads: true } } } } } },
  } });
  if (assets.some(asset => !inactive.some(status => status === asset.contest.status) || asset._count.valuations > 0 ||
    asset.contest.rounds.some(round => round._count.squads > 0))) {
    throw new ConflictException('Withdraw this entry to preserve Fantasy history. Entries used by an opened or archived Fantasy contest cannot be deleted.');
  }
  if (!assets.length) return;
  await tx.fantasyAsset.deleteMany({ where: { id: { in: assets.map(asset => asset.id) } } });
  for (const contestId of new Set(assets.map(asset => asset.contestId))) {
    await tx.auditLog.create({ data: { actorUserId, action: 'FANTASY_DRAFT_ASSETS_REMOVED',
      targetType: 'FantasyContest', targetId: contestId, scopeType: 'TOURNAMENT', scopeId: tournamentId,
      metadata: { operation: 'TOURNAMENT_ENTRY_DELETE', registrationId,
        assetIds: assets.filter(asset => asset.contestId === contestId).map(asset => asset.id) },
    } });
  }
}
