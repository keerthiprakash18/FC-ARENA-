import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { parseDuoGames } from '../results/duo-aggregate.js';
import { deduplicateFixtureRecords, isCanonicalCompletedFixture } from '../tournaments/fixture-deduplication.js';
import type { FantasyFormation, FantasyPosition, FantasyRules, FantasyScoreLine } from './fantasy.contract.js';

export const FANTASY_POSITIONS: readonly FantasyPosition[] = ['GK', 'DEF', 'MID', 'FWD'];
export const FANTASY_RULES: FantasyRules = Object.freeze({ version: 'arena-v1', completed: 2, win: 5, draw: 2,
  goal: 3, cleanSheet: 4, scoringBonus: 3, concededPenalty: -2, captainMultiplier: 2,
  normalization: 'AVERAGE_PER_FIXTURE', duo: 'AVERAGE_INDIVIDUAL_PLUS_AGGREGATE',
  transferCadence: 'WEEKLY', transferIntervalDays: 7, transferIntervalRounds: 5,
  allowAdminParticipation: false, allowLateJoin: false, allowPreFixtureRounds: false,
  autoCreateRounds: 'MANUAL',
  weeklyWindowMode: 'ROLLING',
  selectionMode: 'REGISTRATIONS', enforcePositions: false, maxPlayersPerClub: 2 });

/** Merge stored contest rules JSON with current defaults cleanly without requiring a schema migration. */
export function resolveFantasyRules(raw: unknown): FantasyRules {
  const stored = record(raw);
  const cadence = stored.transferCadence === 'EVERY_5_ROUNDS' || stored.transferCadence === 'EVERY_ROUND' ? stored.transferCadence : 'WEEKLY';
  const selectionMode = stored.selectionMode === 'PLAYERS' ? 'PLAYERS' : 'REGISTRATIONS';
  const rawPositions = record(stored.playerPositions);
  const posMap = new Map<string, FantasyPosition>();
  for (const [uid, pos] of Object.entries(rawPositions)) {
    if (uid !== '__proto__' && uid !== 'constructor' && uid !== 'prototype' && (pos === 'GK' || pos === 'DEF' || pos === 'MID' || pos === 'FWD')) posMap.set(uid, pos);
  }
  const playerPositions = Object.fromEntries(posMap) as Record<string, FantasyPosition>;
  const maxPlayersPerClub = selectionMode === 'PLAYERS'
    ? (typeof stored.maxPlayersPerClub === 'number' && Number.isInteger(stored.maxPlayersPerClub) && stored.maxPlayersPerClub >= 0 && stored.maxPlayersPerClub <= 10
      ? stored.maxPlayersPerClub
      : 2)
    : 0;
  return { ...FANTASY_RULES, ...stored, version: 'arena-v1', transferCadence: cadence,
    transferIntervalDays: Number(stored.transferIntervalDays ?? 7) || 7,
    transferIntervalRounds: Number(stored.transferIntervalRounds ?? 5) || 5,
    allowAdminParticipation: stored.allowAdminParticipation === true,
    allowLateJoin: stored.allowLateJoin === true,
    allowPreFixtureRounds: stored.allowPreFixtureRounds === true,
    autoCreateRounds: stored.autoCreateRounds === 'PER_MATCHDAY' || stored.autoCreateRounds === 'CONTINUOUS_WEEKLY'
      ? stored.autoCreateRounds
      : 'MANUAL',
    weeklyWindowMode: stored.weeklyWindowMode === 'FIXED_24H' ? 'FIXED_24H' : 'ROLLING',
    selectionMode,
    enforcePositions: selectionMode === 'PLAYERS' ? stored.enforcePositions === true : false,
    maxPlayersPerClub,
    ...(Object.keys(playerPositions).length ? { playerPositions } : {}) };
}
export const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const ids = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
export interface Pick { assetId: string; name: string; price: number }
export const picksFrom = (value: unknown): Pick[] => Array.isArray(value) ? value.map(record).filter(item =>
  typeof item.assetId === 'string' && typeof item.name === 'string' && typeof item.price === 'number') as unknown as Pick[] : [];
export const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export interface LiveProgressGame {
  homePlayerId: string;
  awayPlayerId: string;
  homeGoals: number;
  awayGoals: number;
}
export interface LiveScoringFixture {
  id: string;
  status: string;
  homeRegistrationId: string | null;
  awayRegistrationId: string | null;
  games: LiveProgressGame[];
}
export interface ScoringFixture {
  id: string; status: string; sequence: number; homeRegistrationId: string | null; awayRegistrationId: string | null;
  groupId?: string | null; phase?: string; matchday?: number | null; roundNumber?: number;
  match: { id: string; status: string; confirmedResultSubmissionId: string | null; duoGameProgress?: unknown;
    disputes: Array<{ status: string }>;
    resultSubmissions?: Array<{ id: string }>;
    confirmedResult: { id: string; status: string; homeScore: number; awayScore: number; duoGames: unknown;
      statEvents: Array<{ type: string; payload: unknown }> } | null } | null;
}
export interface AssetRound { id: string; registrationId: string; name: string; memberIds: string[]; playerUserId?: string }
export interface PlayerValuationSnapshot {
  userId: string; price: number; rating: number; provisional: boolean; available: boolean;
  position?: FantasyPosition;
  stats: ReturnType<typeof valueAsset>['stats'];
}
export const playerSnapshotsFrom = (value: unknown): PlayerValuationSnapshot[] => {
  const players = record(value).players;
  if (!Array.isArray(players)) return [];
  return players.map(record).filter(p => typeof p.userId === 'string' && typeof p.price === 'number') as unknown as PlayerValuationSnapshot[];
};

export function canonicalFantasyFixtures<T extends ScoringFixture>(fixtures: T[], competitionFormat: string, legType: string): T[] {
  return deduplicateFixtureRecords(fixtures.filter(fixture => {
    if (!isCanonicalCompletedFixture(fixture) || fixture.match!.disputes.some(item => item.status === 'OPEN')) return false;
    const events = fixture.match!.confirmedResult!.statEvents;
    return events.some(event => event.type === 'APPLY') && !events.some(event => event.type === 'REVERSE');
  }), competitionFormat, legType);
}

export function performancePoints(scored: number, conceded: number, rules = FANTASY_RULES, outcome = true) {
  return rules.completed + (outcome ? scored > conceded ? rules.win : scored === conceded ? rules.draw : 0 : 0)
    + scored * rules.goal + (conceded === 0 ? rules.cleanSheet : 0)
    + (scored >= 3 ? rules.scoringBonus : 0) + (conceded >= 3 ? rules.concededPenalty : 0);
}

export function fixtureAssetPoints(fixture: ScoringFixture, asset: AssetRound, mode: string, rules = FANTASY_RULES) {
  if (!fixture.match?.confirmedResult) return null;
  const home = fixture.homeRegistrationId === asset.registrationId;
  if (!home && fixture.awayRegistrationId !== asset.registrationId) return null;
  const result = fixture.match!.confirmedResult!;
  const payload = record(result.statEvents.find(event => event.type === 'APPLY')?.payload);
  const side = record(payload[home ? 'home' : 'away']);
  // A registration can be substituted in place. In registration mode the frozen
  // round roster must match the verified APPLY snapshot; in PLAYERS mode each
  // player is scored strictly on whether they personally played for this club.
  const actualMembers = ids(side.userIds).sort();
  if (side.registrationId !== asset.registrationId || !actualMembers.length) return null;
  if (asset.playerUserId) {
    if (!actualMembers.includes(asset.playerUserId)) return null;
  } else if (actualMembers.join(',') !== [...asset.memberIds].sort().join(',')) {
    return null;
  }
  const scored = home ? result.homeScore : result.awayScore;
  const conceded = home ? result.awayScore : result.homeScore;
  if (![scored, conceded].every(value => Number.isInteger(value) && value >= 0 && value <= 396)) return null;
  const games = ['DUO', 'TEAM'].includes(mode) ? parseDuoGames(result.duoGames) : undefined;
  if (['DUO', 'TEAM'].includes(mode) && result.duoGames != null && !games) return null;
  if (games) {
    const allSides = ['home', 'away'] as const;
    for (const gameSide of allSides) {
      const roster = ids(record(payload[gameSide]).userIds);
      const gameIds = games.map(game => gameSide === 'home' ? game.homePlayerId : game.awayPlayerId);
      if (roster.length < 2 || gameIds.some(id => !roster.includes(id)) || new Set(gameIds).size !== roster.length) return null;
    }
    if (games.reduce((total, game) => total + game.homeGoals, 0) !== result.homeScore ||
      games.reduce((total, game) => total + game.awayGoals, 0) !== result.awayScore ||
      new Set(games.map(game => `${game.homePlayerId}:${game.awayPlayerId}`)).size !== games.length) return null;
    if (asset.playerUserId) {
      const myGames = games.filter(game => (home ? game.homePlayerId : game.awayPlayerId) === asset.playerUserId);
      if (!myGames.length) return null;
      const pts = myGames.reduce((total, game) => total + performancePoints(
        home ? game.homeGoals : game.awayGoals, home ? game.awayGoals : game.homeGoals, rules, true), 0) / myGames.length;
      const gFor = myGames.reduce((total, game) => total + (home ? game.homeGoals : game.awayGoals), 0);
      const gAgainst = myGames.reduce((total, game) => total + (home ? game.awayGoals : game.homeGoals), 0);
      return { points: pts, explanation: `${gFor}–${gAgainst} across ${myGames.length} verified ${mode === 'DUO' ? 'Duo' : 'Team'} game${myGames.length === 1 ? '' : 's'}.` };
    }
    const individual = games.reduce((total, game) => total + performancePoints(
      home ? game.homeGoals : game.awayGoals, home ? game.awayGoals : game.homeGoals, rules, false), 0) / games.length;
    const aggregate = scored > conceded ? rules.win : scored === conceded ? rules.draw : 0;
    const modeLabel = mode === 'DUO' ? 'Duo' : 'Team';
    return { points: individual + aggregate, explanation: `${games.length} verified ${modeLabel} games averaged; aggregate outcome counted once.` };
  }
  if (asset.playerUserId && !actualMembers.includes(asset.playerUserId)) return null;
  return { points: performancePoints(scored, conceded, rules), explanation: `${scored}–${conceded}; verified ${asset.playerUserId ? 'player' : mode === 'SOLO' ? 'individual' : 'registration'} result.` };
}

/** Compute provisional live points from completed 1v1 sub-games in a LIVE DUO/TEAM fixture. */
export function liveFixtureAssetPoints(
  fixture: LiveScoringFixture,
  asset: AssetRound,
  mode: string,
  rules = FANTASY_RULES,
) {
  if (!['DUO', 'TEAM'].includes(mode) || !fixture.games.length) return null;
  const home = fixture.homeRegistrationId === asset.registrationId;
  if (!home && fixture.awayRegistrationId !== asset.registrationId) return null;
  const modeLabel = mode === 'DUO' ? 'Duo' : 'Team';
  if (asset.playerUserId) {
    const myGames = fixture.games.filter(game => (home ? game.homePlayerId : game.awayPlayerId) === asset.playerUserId);
    if (!myGames.length) return null;
    const pts = myGames.reduce((total, game) => total + performancePoints(
      home ? game.homeGoals : game.awayGoals, home ? game.awayGoals : game.homeGoals, rules, true), 0) / myGames.length;
    const gFor = myGames.reduce((total, game) => total + (home ? game.homeGoals : game.awayGoals), 0);
    const gAgainst = myGames.reduce((total, game) => total + (home ? game.awayGoals : game.homeGoals), 0);
    return {
      points: pts,
      explanation: `${gFor}–${gAgainst} across ${myGames.length} live ${modeLabel} game${myGames.length === 1 ? '' : 's'} (live · updating).`,
    };
  }
  const sideGames = fixture.games.filter(game => asset.memberIds.includes(home ? game.homePlayerId : game.awayPlayerId));
  if (!sideGames.length) return null;
  const used = sideGames;
  const individual = used.reduce((total, game) => total + performancePoints(
    home ? game.homeGoals : game.awayGoals, home ? game.awayGoals : game.homeGoals, rules, false), 0) / used.length;
  const scored = fixture.games.reduce((sum, g) => sum + (home ? g.homeGoals : g.awayGoals), 0);
  const conceded = fixture.games.reduce((sum, g) => sum + (home ? g.awayGoals : g.homeGoals), 0);
  const aggregate = scored > conceded ? rules.win : scored === conceded ? rules.draw : 0;
  return {
    points: individual + aggregate,
    explanation: `${used.length} live ${modeLabel} game${used.length === 1 ? '' : 's'} played (${scored}–${conceded} live agg · updating).`,
  };
}

export function scoreSquad(picks: Pick[], captain: string, vice: string, assets: AssetRound[], fixtures: ScoringFixture[],
  scoredFixtures: ScoringFixture[], mode: string, penaltyHundredths: number, rules = FANTASY_RULES,
  liveFixtures: LiveScoringFixture[] = []) {
  const scoredIds = new Set(scoredFixtures.map(item => item.id));
  const lines: FantasyScoreLine[] = picks.map(pick => {
    const asset = assets.find(item => item.id === pick.assetId);
    const verifiedMatches = asset ? scoredFixtures.flatMap(fixture => {
      const scored = fixtureAssetPoints(fixture, asset, mode, rules);
      return scored ? [{ fixtureId: fixture.id, resultId: fixture.match!.confirmedResult!.id,
        points: Math.round(scored.points * 100) / 100, explanation: scored.explanation }] : [];
    }) : [];
    const liveMatches = asset ? liveFixtures.filter(fixture => !scoredIds.has(fixture.id)).flatMap(fixture => {
      const scored = liveFixtureAssetPoints(fixture, asset, mode, rules);
      return scored ? [{ fixtureId: fixture.id, resultId: `live:${fixture.id}`,
        points: Math.round(scored.points * 100) / 100, explanation: scored.explanation }] : [];
    }) : [];
    const matches = [...verifiedMatches, ...liveMatches];
    // Average over scheduled opportunities, including unsettled/cancelled games
    // as zero until verified. More fixtures never buy more scoring opportunity.
    const opportunities = asset ? fixtures.filter(f => f.status !== 'CANCELLED' && (f.homeRegistrationId === asset.registrationId || f.awayRegistrationId === asset.registrationId)).length : 0;
    const base = opportunities ? Math.round(matches.reduce((total, item) => total + item.points, 0) * 100 / opportunities) : 0;
    return { assetId: pick.assetId, name: pick.name, basePoints: base / 100, multiplier: 1, points: base / 100,
      appearances: matches.length, fixtures: matches };
  });
  const captainLine = lines.find(line => line.assetId === captain);
  const multiplied = captainLine?.appearances ? captainLine : lines.find(line => line.assetId === vice && line.appearances > 0);
  if (multiplied) { multiplied.multiplier = rules.captainMultiplier; multiplied.points = Math.round(multiplied.basePoints * rules.captainMultiplier * 100) / 100; }
  const points = Math.round(lines.reduce((total, item) => total + item.points, 0) * 100) - penaltyHundredths;
  return { points, breakdown: lines };
}

export interface HistoryGame { scored: number; conceded: number; opponentStrength?: number }
export function valueAsset(history: HistoryGame[], previousPrice?: number) {
  const games = history.slice(-30); const n = games.length;
  const wins = games.filter(game => game.scored > game.conceded).length;
  const recent = games.slice(-5);
  const winRate = n ? wins / n : null;
  const goalsPerMatch = n ? games.reduce((sum, game) => sum + game.scored, 0) / n : null;
  const concededPerMatch = n ? games.reduce((sum, game) => sum + game.conceded, 0) / n : null;
  const cleanSheetRate = n ? games.filter(game => game.conceded === 0).length / n : null;
  // Unknown completion reliability is not a measured input. Redistribute its
  // proposed weight across supported verified performance metrics.
  const raw = n ? 100 * (0.35 * winRate! + 0.25 * recent.reduce((sum, game) => sum + (game.scored > game.conceded ? 1 : game.scored === game.conceded ? 0.5 : 0), 0) / recent.length
    + 0.15 * Math.min(goalsPerMatch! / 4, 1) + 0.15 * (1 - Math.min(concededPerMatch! / 4, 1))
    + 0.10 * games.reduce((sum, game) => sum + (game.opponentStrength ?? 0.5), 0) / n) : 70;
  const rating = Math.round(70 + (raw - 70) * n / (n + 5));
  const target = Math.max(5, Math.min(30, Math.round(5 + (rating - 40) * 25 / 60)));
  const price = previousPrice === undefined ? target : Math.max(previousPrice - 2, Math.min(previousPrice + 2, target));
  return { price, rating, provisional: n < 5, stats: { matches: n, winRate: winRate === null ? null : Math.round(winRate * 100),
    goalsPerMatch, concededPerMatch, cleanSheetRate: cleanSheetRate === null ? null : Math.round(cleanSheetRate * 100),
    form: games.slice(-5).map(game => game.scored > game.conceded ? 'W' : game.scored === game.conceded ? 'D' : 'L').join('') } };
}

/** Calibrate individual player market pricing across a wide 6M–28M range from verified career performance. */
export function valuePlayer(history: HistoryGame[], previousPrice?: number) {
  const base = valueAsset(history, undefined);
  const n = base.stats.matches;
  const games = history.slice(-30);
  const recent = games.slice(-5);
  const winRate = n ? games.filter(g => g.scored > g.conceded).length / n : 0.45;
  const recentScore = n ? recent.reduce((sum, g) => sum + (g.scored > g.conceded ? 1 : g.scored === g.conceded ? 0.5 : 0), 0) / recent.length : 0.45;
  const attack = base.stats.goalsPerMatch === null ? 0.38 : Math.min(base.stats.goalsPerMatch / 3.5, 1);
  const defense = base.stats.concededPerMatch === null ? 0.42 : 1 - Math.min(base.stats.concededPerMatch / 3.5, 1);
  const clean = base.stats.cleanSheetRate === null ? 0.2 : base.stats.cleanSheetRate / 100;
  const composite = 0.34 * winRate + 0.22 * recentScore + 0.22 * attack + 0.14 * defense + 0.08 * clean;
  const raw = n ? 35 + 63 * composite : 52;
  const rating = Math.round(52 + (raw - 52) * n / (n + 4));
  const target = Math.max(6, Math.min(28, Math.round(6 + (rating - 35) * 22 / 58)));
  const price = previousPrice === undefined ? target : Math.max(previousPrice - 3, Math.min(previousPrice + 3, target));
  return { price, rating, provisional: n < 5, stats: base.stats };
}

/**
 * Calibrates a round's individual player prices so the market fits comfortably inside
 * the contest budget (average squad ≈ 86–90% of budget) while strictly preserving
 * performance ranking from budget enablers (6M–9M) to superstars (up to 20% of budget).
 */
export function calibratePlayerPrices<T extends { price: number; rating: number }>(
  players: T[],
  budget: number,
  squadSize: number,
): T[] {
  if (!players.length || budget <= 0 || squadSize <= 0) return players;
  const maxAllowedAvg = budget / squadSize;
  const targetAvg = (budget * 0.88) / squadSize;
  const currentAvg = players.reduce((sum, p) => sum + p.price, 0) / players.length;
  if (currentAvg <= targetAvg * 1.04) return players;
  const floor = Math.max(1, Math.min(6, Math.floor(maxAllowedAvg)));
  const ceil = Math.max(floor + 2, Math.min(28, Math.round(budget * 0.2)));
  const minR = Math.min(...players.map(p => p.rating));
  const maxR = Math.max(...players.map(p => p.rating));
  if (maxR === minR) {
    const flat = Math.max(floor, Math.min(ceil, Math.floor(targetAvg)));
    return players.map(p => ({ ...p, price: flat }));
  }
  const span = maxR - minR;
  const mapped = players.map(p => {
    const norm = (p.rating - minR) / span;
    const scaled = Math.round(floor + (ceil - floor) * Math.pow(norm, 1.1));
    return { ...p, price: Math.max(floor, Math.min(ceil, scaled)) };
  });
  const mappedAvg = mapped.reduce((sum, p) => sum + p.price, 0) / mapped.length;
  if (mappedAvg <= maxAllowedAvg) return mapped;
  const shrink = targetAvg / mappedAvg;
  return mapped.map(p => ({ ...p, price: Math.max(floor, Math.min(ceil, Math.round(p.price * shrink))) }));
}

export function assignClubPositions<T extends { userId: string; price: number; stats: ReturnType<typeof valueAsset>['stats'] }>(
  players: T[], overrides?: Record<string, FantasyPosition>,
): Map<string, FantasyPosition> {
  const out = new Map<string, FantasyPosition>();
  const remaining: T[] = [];
  for (const player of players) {
    const manual = overrides?.[player.userId];
    if (manual) out.set(player.userId, manual);
    else remaining.push(player);
  }
  if (!remaining.length) return out;
  const slotCycle: FantasyPosition[] = remaining.length === 1 ? ['FWD']
    : remaining.length === 2 ? ['FWD', 'MID']
    : remaining.length === 3 ? ['FWD', 'GK', 'MID']
    : ['FWD', 'GK', 'MID', 'DEF'];
  const neededRoles: FantasyPosition[] = remaining.map((_, idx) => slotCycle[idx % slotCycle.length]);
  // Pick strongest attackers as FWD, playmakers as MID, defensively sound as DEF, clean-sheet anchors as GK
  const pool = [...remaining];
  const pickBest = (scorer: (p: T) => number): T => {
    pool.sort((a, b) => scorer(b) - scorer(a) || b.price - a.price || a.userId.localeCompare(b.userId));
    return pool.shift()!;
  };
  for (const role of neededRoles) {
    let chosen: T;
    if (role === 'FWD') chosen = pickBest(p => (p.stats.goalsPerMatch ?? 0) * 3 + (p.stats.winRate ?? 40) / 50);
    else if (role === 'MID') chosen = pickBest(p => (p.stats.winRate ?? 45) / 25 + (p.stats.goalsPerMatch ?? 0) * 1.5 - (p.stats.concededPerMatch ?? 2));
    else if (role === 'GK') chosen = pickBest(p => (p.stats.cleanSheetRate ?? 15) / 15 - (p.stats.concededPerMatch ?? 2.2) * 2);
    else chosen = pickBest(p => -(p.stats.concededPerMatch ?? 2.0) + (p.stats.cleanSheetRate ?? 10) / 30);
    out.set(chosen.userId, role);
  }
  return out;
}

export function squadFormation(size: number): FantasyFormation {
  if (size < 4) return { GK: { min: 0, max: size }, DEF: { min: 0, max: size }, MID: { min: 0, max: size }, FWD: { min: 0, max: size } };
  const gkMax = size >= 10 ? 2 : 1;
  const outfieldMax = Math.max(1, size - 3);
  return {
    GK: { min: 1, max: gkMax },
    DEF: { min: 1, max: outfieldMax },
    MID: { min: 1, max: outfieldMax },
    FWD: { min: 1, max: outfieldMax },
  };
}

export function minFormationCost(
  assets: Array<{ price: number; available: boolean; position?: FantasyPosition }>,
  size: number,
  formation: FantasyFormation,
): number | null {
  const usable = assets.filter(a => a.available && a.position).sort((a, b) => a.price - b.price);
  if (usable.length < size) return null;
  const counts: Record<FantasyPosition, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
  const chosen = new Set<number>();
  let total = 0;
  for (const pos of FANTASY_POSITIONS) {
    let need = formation[pos].min;
    for (let i = 0; i < usable.length && need > 0; i++) {
      if (!chosen.has(i) && usable[i].position === pos) {
        chosen.add(i); total += usable[i].price; counts[pos]++; need--;
      }
    }
    if (need > 0) return null;
  }
  for (let i = 0; i < usable.length && chosen.size < size; i++) {
    if (chosen.has(i)) continue;
    const pos = usable[i].position!;
    if (counts[pos] < formation[pos].max) {
      chosen.add(i); total += usable[i].price; counts[pos]++;
    }
  }
  return chosen.size === size ? total : null;
}

export function minClubCapCost(
  assets: Array<{ price: number; available: boolean; registrationId?: string }>,
  size: number,
  maxPerClub: number,
): number | null {
  const usable = assets.filter(a => a.available).sort((a, b) => a.price - b.price);
  if (usable.length < size) return null;
  if (maxPerClub <= 0) return usable.slice(0, size).reduce((sum, a) => sum + a.price, 0);
  const counts = new Map<string, number>();
  let picked = 0;
  let total = 0;
  for (const item of usable) {
    if (picked >= size) break;
    if (!item.registrationId) {
      picked++; total += item.price;
      continue;
    }
    const count = counts.get(item.registrationId) ?? 0;
    if (count >= maxPerClub) continue;
    counts.set(item.registrationId, count + 1);
    picked++;
    total += item.price;
  }
  return picked === size ? total : null;
}

export const MIN_COST_INDETERMINATE = 'INDETERMINATE' as const;

/**
 * Jointly computes the minimum valid squad cost respecting both formation limits
 * and max-players-per-club caps (used to prevent impossible rounds from opening).
 * Returns 'INDETERMINATE' if MAX_SEARCH_STEPS is exceeded without finding a valid
 * squad, so callers do not silently drop maxPlayersPerClub.
 */
export function minConstrainedSquadCost(
  assets: Array<{ price: number; available: boolean; position?: FantasyPosition; registrationId?: string }>,
  size: number,
  formation?: FantasyFormation,
  maxPerClub?: number,
): number | null | typeof MIN_COST_INDETERMINATE {
  const usable = assets
    .filter(a => a.available && (!formation || Boolean(a.position)))
    .sort((a, b) => a.price - b.price);
  if (usable.length < size) return null;
  if (!formation) return maxPerClub && maxPerClub > 0 ? minClubCapCost(usable, size, maxPerClub) : usable.slice(0, size).reduce((s, a) => s + a.price, 0);
  if (!maxPerClub || maxPerClub <= 0) return minFormationCost(usable, size, formation);
  const posCounts: Record<FantasyPosition, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
  const clubCounts = new Map<string, number>();
  const suffixPosCount: Array<Record<FantasyPosition, number>> = Array.from(
    { length: usable.length + 1 },
    () => ({ GK: 0, DEF: 0, MID: 0, FWD: 0 }),
  );
  for (let i = usable.length - 1; i >= 0; i--) {
    const prev = suffixPosCount[i + 1];
    const curr = suffixPosCount[i];
    curr.GK = prev.GK;
    curr.DEF = prev.DEF;
    curr.MID = prev.MID;
    curr.FWD = prev.FWD;
    curr[usable[i].position!] += 1;
  }
  const MAX_SEARCH_STEPS = 50_000;
  let steps = 0;
  let hitStepLimit = false;
  let best = Infinity;
  const search = (idx: number, picked: number, cost: number) => {
    if (cost >= best) return;
    if (++steps > MAX_SEARCH_STEPS) {
      hitStepLimit = true;
      return;
    }
    const need = size - picked;
    if (need === 0) {
      if (FANTASY_POSITIONS.every(p => posCounts[p] >= formation[p].min)) best = cost;
      return;
    }
    if (usable.length - idx < need) return;
    let minStill = 0;
    const remainingPos = suffixPosCount[idx];
    for (const p of FANTASY_POSITIONS) {
      if (posCounts[p] < formation[p].min) {
        const deficit = formation[p].min - posCounts[p];
        if (remainingPos[p] < deficit) return;
        minStill += deficit;
      }
    }
    if (minStill > need) return;
    // Tight lower bound using cheapest remaining items that still fit position & club caps.
    let lb = cost;
    let lbPicked = 0;
    for (let k = idx; k < usable.length && lbPicked < need; k++) {
      const candidate = usable[k];
      const candidatePos = candidate.position!;
      if (posCounts[candidatePos] >= formation[candidatePos].max) continue;
      if (candidate.registrationId && (clubCounts.get(candidate.registrationId) ?? 0) >= maxPerClub) continue;
      lb += candidate.price;
      lbPicked++;
    }
    if (lbPicked < need || lb >= best) return;
    const item = usable[idx];
    const pos = item.position!;
    const club = item.registrationId;
    const clubOk = !club || (clubCounts.get(club) ?? 0) < maxPerClub;
    if (posCounts[pos] < formation[pos].max && clubOk) {
      posCounts[pos] += 1;
      if (club) clubCounts.set(club, (clubCounts.get(club) ?? 0) + 1);
      search(idx + 1, picked + 1, cost + item.price);
      posCounts[pos] -= 1;
      if (club) clubCounts.set(club, (clubCounts.get(club) ?? 1) - 1);
    }
    search(idx + 1, picked, cost);
  };
  search(0, 0, 0);
  return Number.isFinite(best) ? best : hitStepLimit ? MIN_COST_INDETERMINATE : null;
}

export function validateSelection(assetIds: string[], captain: string, vice: string, size: number,
  budget: number, assets: Array<{ id: string; price: number; available: boolean; memberIds: string[]; position?: FantasyPosition; registrationId?: string; clubName?: string | null }>,
  manager: string, formation?: FantasyFormation, maxPerClub?: number) {
  if (assetIds.length !== size || new Set(assetIds).size !== size) throw new BadRequestException(`Choose exactly ${size} different selections.`);
  if (captain === vice || !assetIds.includes(captain) || !assetIds.includes(vice)) throw new BadRequestException('Choose different captain and vice-captain selections from your squad.');
  let cost = 0;
  const roleCounts: Record<FantasyPosition, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
  const clubCounts = new Map<string, { count: number; name: string }>();
  for (const id of assetIds) {
    const asset = assets.find(item => item.id === id);
    if (!asset?.available) throw new BadRequestException('One or more selections are unavailable for this round.');
    if (asset.memberIds.includes(manager)) throw new BadRequestException('You cannot select yourself or your own partnership/team.');
    cost += asset.price;
    if (asset.position) {
      roleCounts[asset.position]++;
    } else if (formation) {
      throw new BadRequestException('Every selected player must have an assigned position for formation validation.');
    }
    if (maxPerClub && maxPerClub > 0 && asset.registrationId) {
      const prev = clubCounts.get(asset.registrationId);
      const nextCount = (prev?.count ?? 0) + 1;
      const clubLabel = asset.clubName?.trim() || prev?.name || 'this club';
      clubCounts.set(asset.registrationId, { count: nextCount, name: clubLabel });
      if (nextCount > maxPerClub) {
        throw new BadRequestException(`Select at most ${maxPerClub} player${maxPerClub === 1 ? '' : 's'} from ${clubLabel}.`);
      }
    }
  }
  if (formation) {
    for (const pos of FANTASY_POSITIONS) {
      const rule = formation[pos];
      if (roleCounts[pos] < rule.min) throw new BadRequestException(`Select at least ${rule.min} ${pos} player${rule.min === 1 ? '' : 's'} for your squad.`);
      if (roleCounts[pos] > rule.max) throw new BadRequestException(`You can select at most ${rule.max} ${pos} player${rule.max === 1 ? '' : 's'} for your squad.`);
    }
  }
  if (cost > budget) throw new BadRequestException('This squad exceeds the virtual budget.');
  return cost;
}
