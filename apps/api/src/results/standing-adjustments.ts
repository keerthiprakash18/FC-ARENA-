export interface StandingAdjustmentRecord {
  registrationId: string;
  pointsDelta: number;
  goalsForDelta: number;
  goalsAgainstDelta: number;
  revokedAt?: Date | string | null;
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
 * Aggregates active (non-revoked) admin points and goal penalties per tournament entry.
 * These adjustments affect ONLY team/entry standings — never individual players' match stats.
 */
export function summarizeStandingAdjustments(
  adjustments: readonly StandingAdjustmentRecord[],
): Map<string, StandingAdjustmentTotals> {
  const totals = new Map<string, StandingAdjustmentTotals>();
  for (const adj of adjustments) {
    if (adj.revokedAt) continue;
    const current = totals.get(adj.registrationId) ?? { ...EMPTY_STANDING_ADJUSTMENT };
    current.pointsDelta += adj.pointsDelta;
    current.goalsForDelta += adj.goalsForDelta;
    current.goalsAgainstDelta += adj.goalsAgainstDelta;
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
