import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { ResultsService } from './results.service.js';
import {
  applyStandingAdjustment,
  formatStandingAdjustmentSummary,
  groupAdjustmentsByMatch,
  resolveOfficialMatchScore,
  summarizeStandingAdjustments,
} from './standing-adjustments.js';

describe('standing adjustments helpers', () => {
  it('aggregates active points and goal penalties while ignoring revoked entries', () => {
    const map = summarizeStandingAdjustments([
      { registrationId: 'team-a', pointsDelta: -3, goalsForDelta: -2, goalsAgainstDelta: 0 },
      { registrationId: 'team-a', pointsDelta: 0, goalsForDelta: 0, goalsAgainstDelta: 1 },
      { registrationId: 'team-a', pointsDelta: -5, goalsForDelta: 0, goalsAgainstDelta: 0, revokedAt: new Date() },
      { registrationId: 'team-b', pointsDelta: 2, goalsForDelta: 0, goalsAgainstDelta: 0 },
    ]);

    expect(map.get('team-a')).toEqual({
      pointsDelta: -3,
      goalsForDelta: -2,
      goalsAgainstDelta: 1,
      goalDifferenceDelta: -3,
      count: 2,
    });
    expect(map.get('team-b')).toEqual({
      pointsDelta: 2,
      goalsForDelta: 0,
      goalsAgainstDelta: 0,
      goalDifferenceDelta: 0,
      count: 1,
    });
  });

  it('applies penalties to points, GF, GA, and GD without changing W/D/L or played', () => {
    const row = {
      played: 4,
      wins: 3,
      draws: 0,
      losses: 1,
      goalsFor: 8,
      goalsAgainst: 4,
      goalDifference: 4,
      points: 9,
      form: 'WWLW',
    };
    const adj = summarizeStandingAdjustments([
      { registrationId: 'team-a', pointsDelta: -3, goalsForDelta: -2, goalsAgainstDelta: 1 },
    ]).get('team-a');

    applyStandingAdjustment(row, adj);
    expect(row).toEqual({
      played: 4,
      wins: 3,
      draws: 0,
      losses: 1,
      goalsFor: 6,
      goalsAgainst: 5,
      goalDifference: 1,
      points: 6,
      form: 'WWLW',
    });
    expect(formatStandingAdjustmentSummary(adj)).toEqual(['-3 pts', '-2 GF', '+1 GA']);
  });

  it('supports negative points and goal difference like real football deductions', () => {
    const row = { points: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0 };
    const adj = summarizeStandingAdjustments([
      { registrationId: 'team-a', pointsDelta: -3, goalsForDelta: -2, goalsAgainstDelta: 0 },
    ]).get('team-a');
    applyStandingAdjustment(row, adj);
    expect(row).toEqual({ points: -3, goalsFor: -2, goalsAgainst: 0, goalDifference: -2 });
  });

  it('applies match-linked goal penalties directly to that match official scoreline (clamped >= 0)', () => {
    const adjustments = [
      { registrationId: 'home', matchId: 'match-1', pointsDelta: 0, goalsForDelta: -3, goalsAgainstDelta: 0 },
      { registrationId: 'away', matchId: 'match-1', pointsDelta: -4, goalsForDelta: 0, goalsAgainstDelta: 1 },
      { registrationId: 'home', matchId: 'match-1', pointsDelta: 0, goalsForDelta: -5, goalsAgainstDelta: 0, revokedAt: new Date() },
    ];
    const byMatch = groupAdjustmentsByMatch(adjustments);
    const official = resolveOfficialMatchScore(10, 5, 'home', 'away', byMatch.get('match-1'));
    expect(official).toEqual({
      rawHomeScore: 10,
      rawAwayScore: 5,
      homeScore: 8, // 10 - 3 (home GF) + 1 (away GA)
      awayScore: 5,
      homeGoalsDelta: -2,
      awayGoalsDelta: 0,
      homePointsDelta: 0,
      awayPointsDelta: -4,
      hasGoalAdjustment: true,
      hasPointsAdjustment: true,
      hasAdjustment: true,
      adjustmentCount: 2,
      labels: ['Home: -3 GF', 'Away: -4 pts, +1 GA'],
    });

    // When match-1 goals were already applied to the match scoreline, table summary keeps pointsDelta only (no double-count).
    const tableOnly = summarizeStandingAdjustments(adjustments, new Set(['match-1']));
    expect(tableOnly.get('home')).toEqual({ pointsDelta: 0, goalsForDelta: 0, goalsAgainstDelta: 0, goalDifferenceDelta: 0, count: 1 });
    expect(tableOnly.get('away')).toEqual({ pointsDelta: -4, goalsForDelta: 0, goalsAgainstDelta: 0, goalDifferenceDelta: 0, count: 1 });
  });

  it('clamps match official scores at zero when penalty exceeds raw goals', () => {
    const official = resolveOfficialMatchScore(2, 5, 'home', 'away', [
      { registrationId: 'home', matchId: 'match-2', pointsDelta: 0, goalsForDelta: -4, goalsAgainstDelta: 0 },
    ]);
    expect(official.homeScore).toBe(0);
    expect(official.awayScore).toBe(5);
    expect(official.homeGoalsDelta).toBe(-2);
  });
});

describe('createStandingAdjustment match fixture.phase regression', () => {
  function makeService(matchFixturePhase: 'STAGE' | 'PLAYOFF', confirmedResultSubmissionId: string | null) {
    const matchFindFirst = vi.fn().mockResolvedValue({
      id: 'match-1',
      matchCode: 'FCA-M-1',
      confirmedResultSubmissionId,
      fixture: {
        fixtureCode: 'FCA-F-1',
        phase: matchFixturePhase,
        homeRegistrationId: 'home-reg',
        awayRegistrationId: 'away-reg',
      },
    });
    const adjCreate = vi.fn().mockResolvedValue({
      id: 'adj-1',
      registrationId: 'away-reg',
      matchId: 'match-1',
      pointsDelta: 0,
      goalsForDelta: 0,
      goalsAgainstDelta: 4,
      reason: 'Penalty',
      issuedAt: new Date('2026-12-27T00:00:00Z'),
    });
    const auditCreate = vi.fn().mockResolvedValue({});
    const tx = {
      tournament: { findUnique: vi.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      tournamentRegistration: { findFirst: vi.fn().mockResolvedValue({ id: 'away-reg', entryName: 'AC Milan' }) },
      match: { findFirst: matchFindFirst },
      tournamentStandingAdjustment: { create: adjCreate },
      auditLog: { create: auditCreate },
    };
    const prisma = { $transactionWithRetry: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
    const authorization = { assertCanManageStandings: vi.fn().mockResolvedValue(undefined) };
    const rebuildTournamentStatistics = vi.fn().mockResolvedValue(undefined);
    const service = Object.assign(Object.create(ResultsService.prototype), {
      prisma,
      authorization,
      rebuildTournamentStatistics,
      cache: null,
    });
    return { service, prisma, matchFindFirst, adjCreate, auditCreate, rebuildTournamentStatistics };
  }

  it('selects fixture.phase (not removed fixture.stage) and applies +GA penalty on confirmed STAGE match', async () => {
    const { service, prisma, matchFindFirst, adjCreate, rebuildTournamentStatistics } = makeService('STAGE', 'res-1');
    const res = await service.createStandingAdjustment('admin-1', 't-1', {
      registrationId: 'away-reg',
      matchId: 'match-1',
      goalsAgainstDelta: 4,
      reason: 'Penalty',
    });

    const selectArg = matchFindFirst.mock.calls[0][0].select.fixture.select;
    expect(selectArg).toHaveProperty('phase', true);
    expect(selectArg).not.toHaveProperty('stage');
    expect(prisma.$transactionWithRetry).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
      timeout: 30000,
    });
    expect(adjCreate).toHaveBeenCalledTimes(1);
    expect(rebuildTournamentStatistics).toHaveBeenCalledTimes(1);
    expect(res.data.labels).toEqual(['+4 GA']);
  });

  it('rejects match-linked goal penalty on PLAYOFF fixtures with MATCH_GOAL_ADJUSTMENT_INVALID', async () => {
    const { service, adjCreate } = makeService('PLAYOFF', 'res-1');
    await expect(
      service.createStandingAdjustment('admin-1', 't-1', {
        registrationId: 'away-reg',
        matchId: 'match-1',
        goalsAgainstDelta: 4,
        reason: 'Penalty',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(adjCreate).not.toHaveBeenCalled();
  });
});
