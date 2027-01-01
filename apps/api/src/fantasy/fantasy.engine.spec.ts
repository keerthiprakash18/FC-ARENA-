import { describe, expect, it } from 'vitest';
import { FANTASY_RULES, MIN_COST_INDETERMINATE, assignClubPositions, calibratePlayerPrices, canonicalFantasyFixtures, fixtureAssetPoints, liveFixtureAssetPoints, minClubCapCost, minConstrainedSquadCost, performancePoints, resolveFantasyRules, scoreSquad, squadFormation, validateSelection, valueAsset, valuePlayer, type ScoringFixture } from './fantasy.engine.js';

const asset = (id = 'a', memberIds = [id]) => ({ id, registrationId: id, name: id.toUpperCase(), memberIds });
function fixture(id: string, home: string, away: string, scored = 3, conceded = 0): ScoringFixture {
  return { id, sequence: Number(id.replace(/\D/g, '')) || 1, status: 'COMPLETED', homeRegistrationId: home, awayRegistrationId: away,
    match: { id: `match-${id}`, status: 'COMPLETED', confirmedResultSubmissionId: `result-${id}`, disputes: [],
      confirmedResult: { id: `result-${id}`, status: 'CONFIRMED', homeScore: scored, awayScore: conceded, duoGames: null,
        statEvents: [{ type: 'APPLY', payload: { home: { registrationId: home, userIds: [home] }, away: { registrationId: away, userIds: [away] } } }] } } };
}
const picks = [{ assetId: 'a', name: 'A', price: 18 }, { assetId: 'c', name: 'C', price: 18 }];

describe('canonical Fantasy source', () => {
  it('uses confirmed completed official pointers and APPLY exactly once', () => {
    const a = fixture('f1', 'a', 'b'); const duplicate = { ...a, id: 'f2', sequence: 2 };
    expect(canonicalFantasyFixtures([duplicate, a], 'LEAGUE_ROUND_ROBIN', 'SINGLE_LEG').map(item => item.id)).toEqual(['f1']);
    expect(canonicalFantasyFixtures([duplicate, a], 'CUSTOM_MANUAL', 'SINGLE_LEG')).toHaveLength(2);
  });
  it.each(['pending', 'stale-pointer', 'match-not-completed', 'fixture-not-completed', 'no-apply', 'reversed', 'open-dispute'])('rejects %s', condition => {
    const game = fixture('f1', 'a', 'b'); const match = game.match!; const result = match.confirmedResult!;
    if (condition === 'pending') result.status = 'PENDING_VERIFICATION';
    if (condition === 'stale-pointer') match.confirmedResultSubmissionId = 'stale';
    if (condition === 'match-not-completed') match.status = 'UNSCHEDULED';
    if (condition === 'fixture-not-completed') game.status = 'CANCELLED';
    if (condition === 'no-apply') result.statEvents = [];
    if (condition === 'reversed') result.statEvents.push({ type: 'REVERSE', payload: {} });
    if (condition === 'open-dispute') match.disputes.push({ status: 'OPEN' });
    expect(canonicalFantasyFixtures([game], 'CUSTOM_MANUAL', 'SINGLE_LEG')).toEqual([]);
  });
});

describe('Fantasy normalized scoring', () => {
  it('keeps pending fixture opportunities in the denominator and doubles the captain', () => {
    const first = fixture('f1', 'a', 'b'); const second = fixture('f2', 'c', 'd', 0, 0);
    const pendingA = { ...fixture('f3', 'a', 'd'), status: 'SCHEDULED', match: null };
    const pendingC = { ...fixture('f4', 'c', 'b'), status: 'POSTPONED', match: null };
    const result = scoreSquad(picks, 'a', 'c', [asset('a'), asset('c')], [first, second, pendingA, pendingC], [first, second], 'SOLO', 0);
    expect(result.points).toBe(2700);
    expect(result.breakdown.map(item => [item.basePoints, item.multiplier, item.points])).toEqual([[11.5, 2, 23], [4, 1, 4]]);
  });
  it('reverses a captain and gives the multiplier to the appearing vice-captain', () => {
    const first = { ...fixture('f1', 'a', 'b'), match: null }; const second = fixture('f2', 'c', 'd', 0, 0);
    expect(scoreSquad(picks, 'a', 'c', [asset('a'), asset('c')], [first, second], [second], 'SOLO', 0).points).toBe(1600);
  });
  it('supports negative totals after charged transfers', () => {
    expect(scoreSquad(picks, 'a', 'c', [asset('a'), asset('c')], [], [], 'SOLO', 800).points).toBe(-800);
  });
  it('removes cancelled opportunities, never counts another appearance for them', () => {
    const confirmed = fixture('f1', 'a', 'b'); const cancelled = { ...fixture('f2', 'a', 'd'), status: 'CANCELLED', match: null };
    expect(scoreSquad([picks[0]], 'a', 'c', [asset('a')], [confirmed, cancelled], [confirmed], 'SOLO', 0).points).toBe(4600);
  });
  it('does not infer a forfeit from an ordinary 3–0 result', () => { expect(performancePoints(3, 0)).toBe(23); });
  it('excludes a substitute from an earlier frozen roster', () => { expect(fixtureAssetPoints(fixture('f1', 'a', 'b'), asset('a', ['replacement']), 'SOLO')).toBeNull(); });
  it('scores unchanged players in PLAYERS mode when a teammate is replaced mid-round', () => {
    const game = fixture('f1', 'barca', 'juve', 8, 5);
    game.match!.confirmedResult!.duoGames = [
      { homePlayerId: 'aruns', awayPlayerId: 'j1', homeGoals: 3, awayGoals: 0 },
      { homePlayerId: 'thowfiq', awayPlayerId: 'j2', homeGoals: 3, awayGoals: 0 },
      { homePlayerId: 'madhan', awayPlayerId: 'j3', homeGoals: 1, awayGoals: 4 },
      { homePlayerId: 'yugesh-new', awayPlayerId: 'j4', homeGoals: 1, awayGoals: 1 },
    ];
    game.match!.confirmedResult!.statEvents[0].payload = {
      home: { registrationId: 'barca', userIds: ['aruns', 'thowfiq', 'madhan', 'yugesh-new'] },
      away: { registrationId: 'juve', userIds: ['j1', 'j2', 'j3', 'j4'] },
    };
    const frozenRoster = ['aruns', 'thowfiq', 'madhan', 'vexu-old'];
    // Unchanged players keep their verified individual game points
    const aruns = fixtureAssetPoints(game, { id: 'aruns', registrationId: 'barca', name: 'Aruns', memberIds: frozenRoster, playerUserId: 'aruns' }, 'TEAM');
    expect(aruns?.points).toBe(23); // 2 + 5 + 9 + 4 CS + 3 bonus
    const madhan = fixtureAssetPoints(game, { id: 'madhan', registrationId: 'barca', name: 'Madhancr7', memberIds: frozenRoster, playerUserId: 'madhan' }, 'TEAM');
    expect(madhan?.points).toBe(3); // 2 + 3 - 2 conceded
    // Departed player who did not play scores null
    const departed = fixtureAssetPoints(game, { id: 'vexu-old', registrationId: 'barca', name: 'VEXU', memberIds: frozenRoster, playerUserId: 'vexu-old' }, 'TEAM');
    expect(departed).toBeNull();
    // Strict club-registration mode still requires exact frozen roster equality
    const clubMode = fixtureAssetPoints(game, { id: 'barca', registrationId: 'barca', name: 'Barcelona', memberIds: frozenRoster }, 'TEAM');
    expect(clubMode).toBeNull();
  });
  it('does not multiply TEAM performance by roster size', () => {
    const game = fixture('f1', 'a', 'b', 2, 0);
    game.match!.confirmedResult!.statEvents[0].payload = { home: { registrationId: 'a', userIds: ['p1', 'p2', 'p3'] }, away: { registrationId: 'b', userIds: ['q1', 'q2', 'q3'] } };
    expect(fixtureAssetPoints(game, asset('a', ['p1', 'p2', 'p3']), 'TEAM')?.points).toBe(17);
  });
  it.each([2, 4])('averages %s verified Duo games and counts one aggregate outcome', count => {
    const game = fixture('f1', 'a', 'b', count === 2 ? 5 : 10, count === 2 ? 3 : 6);
    const games = [{ homePlayerId: 'a1', awayPlayerId: 'b1', homeGoals: 3, awayGoals: 1 },
      { homePlayerId: 'a2', awayPlayerId: 'b2', homeGoals: 2, awayGoals: 2 }];
    if (count === 4) games.push({ ...games[0], awayPlayerId: 'b2' }, { ...games[1], awayPlayerId: 'b1' });
    game.match!.confirmedResult!.duoGames = games;
    game.match!.confirmedResult!.statEvents[0].payload = { home: { registrationId: 'a', userIds: ['a1', 'a2'] }, away: { registrationId: 'b', userIds: ['b1', 'b2'] } };
    expect(fixtureAssetPoints(game, asset('a', ['a1', 'a2']), 'DUO')?.points).toBe(16);
    game.match!.confirmedResult!.homeScore += 1;
    expect(fixtureAssetPoints(game, asset('a', ['a1', 'a2']), 'DUO')).toBeNull();
  });
});

describe('virtual market and selection integrity', () => {
  it('gives new entrants a feasible transparent provisional price and unknown metrics', () => {
    const price = valueAsset([]);
    expect(price).toMatchObject({ price: 18, rating: 70, provisional: true, stats: { matches: 0, winRate: null, goalsPerMatch: null, form: '' } });
    expect(price.price * 5).toBeLessThanOrEqual(100);
  });
  it('shrinks a one-match outlier and caps inter-round price changes', () => {
    const outlier = valueAsset([{ scored: 99, conceded: 0 }]);
    expect(outlier.rating).toBeLessThan(80); expect(outlier.provisional).toBe(true);
    const elite = valueAsset(Array.from({ length: 30 }, () => ({ scored: 4, conceded: 0 })), 10);
    expect(elite.price).toBeLessThanOrEqual(12);
    const losing = valueAsset(Array.from({ length: 30 }, () => ({ scored: 0, conceded: 4 })), 25);
    expect(losing.price).toBeGreaterThanOrEqual(23);
  });
  it('uses only the most recent 30 samples and most recent five for form', () => {
    const history = [{ scored: 99, conceded: 0 }, ...Array.from({ length: 30 }, () => ({ scored: 0, conceded: 1 }))];
    expect(valueAsset(history).stats).toMatchObject({ matches: 30, winRate: 0, form: 'LLLLL' });
  });
  const market = [{ id: 'a', price: 18, available: true, memberIds: ['a1', 'old-manager'] }, { id: 'b', price: 18, available: true, memberIds: ['b1'] }];
  it('checks every frozen team member, budget, distinct picks and captain ownership', () => {
    expect(() => validateSelection(['a', 'b'], 'a', 'b', 2, 100, market, 'old-manager')).toThrow(/yourself/);
    expect(() => validateSelection(['a', 'b'], 'a', 'b', 2, 35, market, 'outsider')).toThrow(/budget/);
    expect(() => validateSelection(['a', 'a'], 'a', 'b', 2, 100, market, 'outsider')).toThrow(/different/);
    expect(() => validateSelection(['a', 'b'], 'a', 'a', 2, 100, market, 'outsider')).toThrow(/captain/);
    expect(validateSelection(['a', 'b'], 'a', 'b', 2, 36, market, 'outsider')).toBe(36);
  });

  it('prices star, rookie, and struggling players across tiers and enforces 7-player formation rules', () => {
    const star = valuePlayer(Array.from({ length: 30 }, () => ({ scored: 4, conceded: 1 })));
    const rookie = valuePlayer([]);
    const cold = valuePlayer(Array.from({ length: 24 }, () => ({ scored: 0, conceded: 4 })));
    expect(star.price).toBeGreaterThanOrEqual(22);
    expect(rookie).toMatchObject({ price: 12, rating: 52, provisional: true });
    expect(cold.price).toBeLessThanOrEqual(9);
    expect(star.price - cold.price).toBeGreaterThanOrEqual(13);

    const clubRoles = assignClubPositions([
      { userId: 'u1', price: 24, stats: star.stats },
      { userId: 'u2', price: 18, stats: valuePlayer(Array.from({ length: 20 }, () => ({ scored: 2, conceded: 1 }))).stats },
      { userId: 'u3', price: 14, stats: valuePlayer(Array.from({ length: 20 }, () => ({ scored: 1, conceded: 1 }))).stats },
      { userId: 'u4', price: 12, stats: valuePlayer(Array.from({ length: 20 }, () => ({ scored: 0, conceded: 0 }))).stats },
    ]);
    expect([...new Set(clubRoles.values())].sort()).toEqual(['DEF', 'FWD', 'GK', 'MID']);
    expect(clubRoles.get('u1')).toBe('FWD');
    expect(clubRoles.get('u4')).toBe('GK');

    const form7 = squadFormation(7);
    expect(form7.GK).toEqual({ min: 1, max: 1 });
    const pool = [
      { id: 'gk1', price: 14, available: true, memberIds: ['gk1'], position: 'GK' as const },
      { id: 'def1', price: 12, available: true, memberIds: ['def1'], position: 'DEF' as const },
      { id: 'def2', price: 12, available: true, memberIds: ['def2'], position: 'DEF' as const },
      { id: 'mid1', price: 16, available: true, memberIds: ['mid1'], position: 'MID' as const },
      { id: 'mid2', price: 16, available: true, memberIds: ['mid2'], position: 'MID' as const },
      { id: 'fwd1', price: 24, available: true, memberIds: ['fwd1'], position: 'FWD' as const },
      { id: 'fwd2', price: 18, available: true, memberIds: ['fwd2'], position: 'FWD' as const },
      { id: 'fwd3', price: 15, available: true, memberIds: ['fwd3'], position: 'FWD' as const },
    ];
    expect(() => validateSelection(['def1', 'def2', 'mid1', 'mid2', 'fwd1', 'fwd2', 'fwd3'], 'fwd1', 'mid1', 7, 150, pool, 'mgr', form7)).toThrow(/Select at least 1 GK/);
    expect(validateSelection(['gk1', 'def1', 'def2', 'mid1', 'mid2', 'fwd1', 'fwd2'], 'fwd1', 'mid1', 7, 120, pool, 'mgr', form7)).toBe(112);
    // Custom manager 7-player attacking formation (1 GK, 2 DEF, 1 MID, 3 FWD = 1-2-1-3)
    expect(validateSelection(['gk1', 'def1', 'def2', 'mid1', 'fwd1', 'fwd2', 'fwd3'], 'fwd1', 'mid1', 7, 150, pool, 'mgr', form7)).toBe(111);
  });

  it('defaults PLAYERS mode to Normal Players (enforcePositions=false) with Dream11-style max-per-club limit', () => {
    const defaultRules = resolveFantasyRules({ selectionMode: 'PLAYERS' });
    expect(defaultRules.enforcePositions).toBe(false);
    expect(defaultRules.maxPlayersPerClub).toBe(2);
    expect(resolveFantasyRules({ selectionMode: 'PLAYERS', enforcePositions: true, maxPlayersPerClub: 3 })).toMatchObject({
      enforcePositions: true, maxPlayersPerClub: 3,
    });

    const clubPool = [
      { id: 'a1', price: 12, available: true, memberIds: ['a1'], registrationId: 'club-a', clubName: 'Real Madrid' },
      { id: 'a2', price: 14, available: true, memberIds: ['a2'], registrationId: 'club-a', clubName: 'Real Madrid' },
      { id: 'a3', price: 16, available: true, memberIds: ['a3'], registrationId: 'club-a', clubName: 'Real Madrid' },
      { id: 'b1', price: 15, available: true, memberIds: ['b1'], registrationId: 'club-b', clubName: 'Barcelona' },
      { id: 'b2', price: 18, available: true, memberIds: ['b2'], registrationId: 'club-b', clubName: 'Barcelona' },
      { id: 'c1', price: 13, available: true, memberIds: ['c1'], registrationId: 'club-c', clubName: 'Arsenal' },
      { id: 'd1', price: 17, available: true, memberIds: ['d1'], registrationId: 'club-d', clubName: 'Liverpool' },
    ];
    expect(minClubCapCost(clubPool, 5, 2)).toBe(71);
    // Blocks 3 picks from Real Madrid when maxPerClub = 2
    expect(() => validateSelection(['a1', 'a2', 'a3', 'b1', 'c1'], 'b1', 'a1', 5, 100, clubPool, 'mgr', undefined, 2))
      .toThrow(/Select at most 2 players from Real Madrid/);
    // Allows <= 2 players per club without needing GK/DEF/MID/FWD buckets
    expect(validateSelection(['a1', 'a2', 'b1', 'c1', 'd1'], 'b1', 'a1', 5, 100, clubPool, 'mgr', undefined, 2)).toBe(71);
    // Relaxes cleanly if fewer clubs than ceil(squadSize / maxPerClub) exist
    expect(minClubCapCost(clubPool.slice(0, 5), 5, 2)).toBeNull();
  });

  it('scores live DUO/TEAM sub-games from duoGameProgress and avoids double-counting once confirmed', () => {
    const assets = [
      { id: 'p1', registrationId: 'club-a', name: 'P1', memberIds: ['p1', 'p2'], playerUserId: 'p1' },
      { id: 'p2', registrationId: 'club-a', name: 'P2', memberIds: ['p1', 'p2'], playerUserId: 'p2' },
      { id: 'p3', registrationId: 'club-b', name: 'P3', memberIds: ['p3', 'p4'], playerUserId: 'p3' },
    ];
    const picks = [
      { assetId: 'p1', name: 'P1', price: 15 },
      { assetId: 'p3', name: 'P3', price: 15 },
    ];
    const liveOpportunities = [
      { id: 'fx-live', status: 'LIVE', sequence: 1, homeRegistrationId: 'club-a', awayRegistrationId: 'club-b', match: null },
    ];
    const liveFixtures = [
      {
        id: 'fx-live',
        status: 'LIVE',
        homeRegistrationId: 'club-a',
        awayRegistrationId: 'club-b',
        games: [{ homePlayerId: 'p1', awayPlayerId: 'p3', homeGoals: 4, awayGoals: 0 }],
      },
    ];
    const liveScore = scoreSquad(picks, 'p1', 'p3', assets, liveOpportunities, [], 'TEAM', 0, FANTASY_RULES, liveFixtures);
    // P1 won 4-0: 2 (comp) + 5 (win) + 12 (4 goals) + 4 (CS) + 3 (3+ goals) = 26, captain 2x = 52
    // P3 lost 0-4: 2 (comp) - 2 (3+ conceded) = 0
    expect(liveScore.points).toBe(5200);
    expect(liveScore.breakdown[0]).toMatchObject({ assetId: 'p1', points: 52, appearances: 1 });
    expect(liveScore.breakdown[0].fixtures[0].resultId).toBe('live:fx-live');
    expect(liveScore.breakdown[1]).toMatchObject({ assetId: 'p3', points: 0, appearances: 1 });
  });

  it('calibrates expensive player pools comfortably inside 100M for 7-player squads while preserving rank order', () => {
    const raw = [
      { id: 'p1', rating: 45, price: 10 },
      { id: 'p2', rating: 47, price: 11 },
      { id: 'p3', rating: 52, price: 12 },
      { id: 'p4', rating: 56, price: 14 },
      { id: 'p5', rating: 60, price: 15 },
      { id: 'p6', rating: 65, price: 17 },
      { id: 'p7', rating: 70, price: 19 },
      { id: 'p8', rating: 75, price: 21 },
    ];
    const scaled = calibratePlayerPrices(raw, 100, 7);
    expect(scaled[0].price).toBe(6);
    expect(scaled[scaled.length - 1].price).toBe(20);
    for (let i = 1; i < scaled.length; i++) {
      expect(scaled[i].price).toBeGreaterThanOrEqual(scaled[i - 1].price);
    }
    const avg = scaled.reduce((sum, p) => sum + p.price, 0) / scaled.length;
    expect(avg).toBeLessThanOrEqual(13.5);
    expect(scaled.filter(p => p.price <= 9).length).toBeGreaterThanOrEqual(2);
  });

  it('handles tied ratings and low budgets in calibratePlayerPrices without exceeding budget per slot', () => {
    const tied = [
      { id: 't1', rating: 70, price: 19 },
      { id: 't2', rating: 70, price: 19 },
      { id: 't3', rating: 70, price: 19 },
    ];
    const scaledTied = calibratePlayerPrices(tied, 100, 7);
    expect(scaledTied.every(p => p.price <= Math.floor(100 / 7))).toBe(true);

    const lowBudget = calibratePlayerPrices(
      [{ id: 'a', rating: 50, price: 10 }, { id: 'b', rating: 60, price: 12 }],
      20,
      5,
    );
    expect(lowBudget.every(p => p.price <= 4)).toBe(true);
  });

  it('jointly checks formation and maxPlayersPerClub feasibility in minConstrainedSquadCost', () => {
    const formation = squadFormation(4); // 1 GK, 1 DEF, 1 MID, 1 FWD
    const impossible = [
      { price: 6, available: true, position: 'GK' as const, registrationId: 'club-a' },
      { price: 6, available: true, position: 'DEF' as const, registrationId: 'club-a' },
      { price: 6, available: true, position: 'MID' as const, registrationId: 'club-b' },
      { price: 6, available: true, position: 'FWD' as const, registrationId: 'club-b' },
    ];
    expect(minConstrainedSquadCost(impossible, 4, formation, 1)).toBeNull();
    expect(minConstrainedSquadCost(impossible, 4, formation, 2)).toBe(24);
  });

  it('returns null from liveFixtureAssetPoints when sideGames is empty for registration assets', () => {
    const liveFx = {
      id: 'fx-1',
      status: 'LIVE',
      homeRegistrationId: 'club-a',
      awayRegistrationId: 'club-b',
      games: [{ homePlayerId: 'other-1', awayPlayerId: 'other-2', homeGoals: 2, awayGoals: 1 }],
    };
    const clubAsset = { id: 'club-a', registrationId: 'club-a', name: 'Club A', memberIds: ['a1', 'a2'] };
    expect(liveFixtureAssetPoints(liveFx, clubAsset, 'DUO')).toBeNull();
  });

  it('rejects untyped picks when formation enforcement is enabled', () => {
    const formation = squadFormation(4);
    const pool = [
      { id: 'p1', price: 10, available: true, memberIds: ['p1'], position: 'GK' as const },
      { id: 'p2', price: 10, available: true, memberIds: ['p2'], position: 'DEF' as const },
      { id: 'p3', price: 10, available: true, memberIds: ['p3'], position: 'MID' as const },
      { id: 'p4', price: 10, available: true, memberIds: ['p4'] },
    ];
    expect(() => validateSelection(['p1', 'p2', 'p3', 'p4'], 'p1', 'p2', 4, 100, pool, 'mgr', formation))
      .toThrow(/assigned position/);
  });

  it('terminates quickly on large infeasible minConstrainedSquadCost pools', () => {
    const formation = squadFormation(7);
    const large = Array.from({ length: 40 }, (_, i) => ({
      price: 6 + (i % 5),
      available: true,
      position: (['DEF', 'MID', 'FWD'][i % 3]) as 'DEF' | 'MID' | 'FWD',
      registrationId: `club-${i % 10}`,
    }));
    expect(minConstrainedSquadCost(large, 7, formation, 1)).toBeNull();
  });

  it('returns INDETERMINATE when MAX_SEARCH_STEPS is exceeded instead of null', () => {
    const formation = squadFormation(7);
    // Construct a pool where every position exists (so suffixPosCount doesn't prune)
    // and every club cap / position combination fails only after exhausting MAX_SEARCH_STEPS.
    const pool = [
      ...Array.from({ length: 40 }, () => ({ price: 6, available: true, position: 'DEF' as const, registrationId: 'club-a' })),
      ...Array.from({ length: 40 }, () => ({ price: 6, available: true, position: 'MID' as const, registrationId: 'club-b' })),
      ...Array.from({ length: 40 }, () => ({ price: 6, available: true, position: 'FWD' as const, registrationId: 'club-c' })),
      ...Array.from({ length: 2 }, () => ({ price: 6, available: true, position: 'GK' as const, registrationId: 'club-a' })),
    ];
    expect(minConstrainedSquadCost(pool, 7, formation, 1)).toBe(MIN_COST_INDETERMINATE);
  });
});
