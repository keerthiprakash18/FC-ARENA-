export interface StandingAdjustmentRecord {
  registrationId: string;
  matchId?: string | null;
  pointsDelta: number;
  goalsForDelta: number;
  goalsAgainstDelta: number;
  revokedAt?: Date | string | null;
}

export interface OfficialMatchScore {
  rawHomeScore: number;
  rawAwayScore: number;
  homeScore: number;
  awayScore: number;
  homeGoalsDelta: number;
  awayGoalsDelta: number;
  homePointsDelta: number;
  awayPointsDelta: number;
  hasGoalAdjustment: boolean;
  hasPointsAdjustment: boolean;
  hasAdjustment: boolean;
  adjustmentCount: number;
  labels: string[];
}

export interface StandingAdjustmentTotals {
  pointsDelta: number;
  goalsForDelta: number;
  goalsAgainstDelta: number;
  goalDifferenceDelta: number;
  count: number;
}

export const EMPTY_STANDING_ADJUSTMENT: StandingAdjustmentTotals = {
  pointsDelta: 0,
  goalsForDelta: 0,
  goalsAgainstDelta: 0,
  goalDifferenceDelta: 0,
  count: 0,
};

/**
 * Groups active (non-revoked) adjustments that are linked to a specific match.
 */
export function groupAdjustmentsByMatch(
  adjustments: readonly StandingAdjustmentRecord[],
): Map<string, StandingAdjustmentRecord[]> {
  const byMatch = new Map<string, StandingAdjustmentRecord[]>();
  for (const adj of adjustments) {
    if (adj.revokedAt || !adj.matchId) continue;
    const list = byMatch.get(adj.matchId) ?? [];
    list.push(adj);
    byMatch.set(adj.matchId, list);
  }
  return byMatch;
}

/**
 * Resolves the official match score after applying active match-linked goal adjustments.
 * Raw submission scores remain untouched; goal deltas adjust the match scoreline (clamped >= 0)
 * so both teams' W/D/L, GF, GA, GD, points, and form stay consistent with that match.
 */
export function resolveOfficialMatchScore(
  rawHomeScore: number,
  rawAwayScore: number,
  homeRegistrationId: string | null | undefined,
  awayRegistrationId: string | null | undefined,
  matchAdjustments?: readonly StandingAdjustmentRecord[] | null,
): OfficialMatchScore {
  let homeGoalsDelta = 0;
  let awayGoalsDelta = 0;
  let homePointsDelta = 0;
  let awayPointsDelta = 0;
  let adjustmentCount = 0;
  const labels: string[] = [];

  for (const adj of matchAdjustments ?? []) {
    if (adj.revokedAt) continue;
    const isHome = Boolean(homeRegistrationId && adj.registrationId === homeRegistrationId);
    const isAway = Boolean(awayRegistrationId && adj.registrationId === awayRegistrationId);
    if (!isHome && !isAway) continue;
    adjustmentCount += 1;
    if (isHome) {
      homeGoalsDelta += adj.goalsForDelta;
      awayGoalsDelta += adj.goalsAgainstDelta;
      homePointsDelta += adj.pointsDelta;
    } else {
      awayGoalsDelta += adj.goalsForDelta;
      homeGoalsDelta += adj.goalsAgainstDelta;
      awayPointsDelta += adj.pointsDelta;
    }
    const sideLabel = isHome ? 'Home' : 'Away';
    const parts = formatStandingAdjustmentSummary(adj);
    if (parts.length > 0) labels.push(`${sideLabel}: ${parts.join(', ')}`);
  }

  const homeScore = Math.max(0, rawHomeScore + homeGoalsDelta);
  const awayScore = Math.max(0, rawAwayScore + awayGoalsDelta);
  const hasGoalAdjustment =
    homeGoalsDelta !== 0 || awayGoalsDelta !== 0 || homeScore !== rawHomeScore || awayScore !== rawAwayScore;
  const hasPointsAdjustment = homePointsDelta !== 0 || awayPointsDelta !== 0;

  return {
    rawHomeScore,
    rawAwayScore,
    homeScore,
    awayScore,
    homeGoalsDelta: homeScore - rawHomeScore,
    awayGoalsDelta: awayScore - rawAwayScore,
    homePointsDelta,
    awayPointsDelta,
    hasGoalAdjustment,
    hasPointsAdjustment,
    hasAdjustment: adjustmentCount > 0,
    adjustmentCount,
    labels,
  };
}

/**
 * Aggregates active (non-revoked) admin points and goal penalties per tournament entry.
 * When `appliedMatchScoreIds` is provided, goal deltas for those already-scored matches are
 * excluded from the table-level offset so they are never double-counted with resolveOfficialMatchScore().
 */
export function summarizeStandingAdjustments(
  adjustments: readonly StandingAdjustmentRecord[],
  appliedMatchScoreIds?: ReadonlySet<string>,
): Map<string, StandingAdjustmentTotals> {
  const totals = new Map<string, StandingAdjustmentTotals>();
  for (const adj of adjustments) {
    if (adj.revokedAt) continue;
    // Exclude match-linked goal deltas only when already applied via resolveOfficialMatchScore().
    const skipGoalOffset = Boolean(adj.matchId && appliedMatchScoreIds?.has(adj.matchId));
    const gf = skipGoalOffset ? 0 : adj.goalsForDelta;
    const ga = skipGoalOffset ? 0 : adj.goalsAgainstDelta;
    const current = totals.get(adj.registrationId) ?? { ...EMPTY_STANDING_ADJUSTMENT };
    current.pointsDelta += adj.pointsDelta;
    current.goalsForDelta += gf;
    current.goalsAgainstDelta += ga;
    current.goalDifferenceDelta = current.goalsForDelta - current.goalsAgainstDelta;
    current.count += 1;
    totals.set(adj.registrationId, current);
  }
  return totals;
}

export function applyStandingAdjustment<
  T extends {
    points: number;
    goalsFor: number;
    goalsAgainst: number;
    goalDifference: number;
  },
>(target: T, adjustment?: StandingAdjustmentTotals | null): T {
  if (!adjustment || adjustment.count === 0) return target;
  target.points += adjustment.pointsDelta;
  target.goalsFor += adjustment.goalsForDelta;
  target.goalsAgainst += adjustment.goalsAgainstDelta;
  target.goalDifference = target.goalsFor - target.goalsAgainst;
  return target;
}

export function formatStandingAdjustmentSummary(
  adjustment?: Pick<StandingAdjustmentTotals, 'pointsDelta' | 'goalsForDelta' | 'goalsAgainstDelta'> | null,
): string[] {
  if (!adjustment) return [];
  const parts: string[] = [];
  if (adjustment.pointsDelta !== 0) {
    parts.push(`${adjustment.pointsDelta > 0 ? '+' : ''}${adjustment.pointsDelta} pts`);
  }
  if (adjustment.goalsForDelta !== 0) {
    parts.push(`${adjustment.goalsForDelta > 0 ? '+' : ''}${adjustment.goalsForDelta} GF`);
  }
  if (adjustment.goalsAgainstDelta !== 0) {
    parts.push(`${adjustment.goalsAgainstDelta > 0 ? '+' : ''}${adjustment.goalsAgainstDelta} GA`);
  }
  return parts;
}
