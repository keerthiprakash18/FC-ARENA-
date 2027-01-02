import { authenticatedRequest } from '@/lib/auth-client';

/** Public Fantasy API contract. Prices are virtual millions; points use display units. */
export type ContestStatus = 'DRAFT' | 'OPEN' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
export type RoundStatus = 'DRAFT' | 'OPEN' | 'LOCKED' | 'FINALIZED';
export type FantasyTransferCadence = 'WEEKLY' | 'EVERY_5_ROUNDS' | 'EVERY_ROUND';
export type FantasyRoundMode = 'MANUAL' | 'PER_MATCHDAY' | 'CONTINUOUS_WEEKLY';
export type FantasyWeeklyWindowMode = 'ROLLING' | 'FIXED_24H';
export type FantasySelectionMode = 'PLAYERS' | 'REGISTRATIONS';
export type FantasyPosition = 'GK' | 'DEF' | 'MID' | 'FWD';
export type FantasyFormation = Record<FantasyPosition, { min: number; max: number }>;
export interface FantasyRules {
  version: 'arena-v1'; completed: number; win: number; draw: number; goal: number;
  cleanSheet: number; scoringBonus: number; concededPenalty: number; captainMultiplier: number;
  normalization: 'AVERAGE_PER_FIXTURE'; duo: 'AVERAGE_INDIVIDUAL_PLUS_AGGREGATE';
  selectionMode?: FantasySelectionMode;
  enforcePositions?: boolean;
  maxPlayersPerClub?: number;
  playerPositions?: Record<string, FantasyPosition>;
  transferCadence?: FantasyTransferCadence; transferIntervalDays?: number; transferIntervalRounds?: number;
  allowAdminParticipation?: boolean; allowLateJoin?: boolean; allowPreFixtureRounds?: boolean;
  autoCreateRounds?: FantasyRoundMode;
  weeklyWindowMode?: FantasyWeeklyWindowMode;
}
export interface FantasyTransferWindow {
  cadence: FantasyTransferCadence; allowed: boolean; emergencyOnly: boolean; reason: string | null;
  nextChangeAt: string | null; nextChangeRoundNumber: number | null;
  lastChangedAt: string | null; lastChangedRoundNumber: number | null;
}
export interface FantasyMarketAsset {
  id: string; registrationId: string; name: string; imageUrl: string | null;
  position?: FantasyPosition;
  clubName?: string | null; clubLogoUrl?: string | null;
  memberNames: string[]; price: number; previousPrice: number | null; rating: number;
  provisional: boolean; available: boolean; selectable: boolean; unavailableReason: string | null;
  form: string; matches: number; winRate: number | null; goalsPerMatch: number | null;
  concededPerMatch: number | null; cleanSheetRate: number | null; selectionPercentage: number | null;
  points: number; upcomingOpponent: string | null;
}
export interface FantasyRoundView {
  id: string; number: number; name: string; deadlineAt: string; status: RoundStatus;
  squadSize: number; fixtureIds: string[]; fixtureCount: number; revision: number;
  lastScoredAt: string | null; lockedAt: string | null;
}
export interface FantasyScoreLine {
  assetId: string; name: string; basePoints: number; multiplier: number; points: number;
  appearances: number; fixtures: Array<{ fixtureId: string; resultId: string; points: number; explanation: string }>;
}
export interface FantasySquadView {
  id: string; roundId: string; name: string; assetIds: string[]; captainAssetId: string;
  viceCaptainAssetId: string; picks: Array<{ assetId: string; name: string; price: number; imageUrl?: string | null }>;
  budgetUsed: number; revision: number; transfersUsed: number; freeTransfersRemaining: number;
  transferPenalty: number; points: number; locked: boolean; breakdown: FantasyScoreLine[];
}
export interface FantasyContestCard {
  id: string; tournamentId: string; name: string; status: ContestStatus; mode: 'SOLO' | 'DUO' | 'TEAM';
  tournamentName: string; tournamentLogoUrl: string | null; leagueName: string; budget: number;
  squadSize: number; managerCount: number; currentRound: FantasyRoundView | null; joined: boolean;
  selectionMode?: FantasySelectionMode; transferCadence?: FantasyTransferCadence;
  autoCreateRounds?: FantasyRoundMode;
  weeklyWindowMode?: FantasyWeeklyWindowMode;
}
export interface FantasyFixtureView {
  id: string; name: string; roundName: string; scheduledAt: string | null; status: string;
  homeRegistrationId: string | null; awayRegistrationId: string | null; assigned: boolean;
  roundNumber?: number; published?: boolean;
}
export interface FantasyContestDetail {
  management?: { version: string; canEditSettings: boolean; canDelete: boolean; deleteBlockedReason: string | null;
    deletableRoundIds: string[]; publishBlockedReason: string | null };
  contest: FantasyContestCard; rules: FantasyRules; freeTransfers: number; transferPenalty: number;
  rounds: FantasyRoundView[]; market: FantasyMarketAsset[]; editableRoundId: string | null;
  myEntry: { id: string; name: string; totalPoints: number; squads: FantasySquadView[] } | null;
  permissions: { canManage: boolean; canJoin: boolean; joinBlockedReason: string | null };
  transferWindow?: FantasyTransferWindow;
  formation?: FantasyFormation | null;
  maxPlayersPerClub?: number | null;
  fixtures: FantasyFixtureView[]; scoringNotice: string;
}
export interface FantasyLeaderboard {
  roundId: string | null; updatedAt: string | null; revision: number;
  rows: Array<{ rank: number; entryId: string; managerName: string; managerImageUrl?: string | null; squadName: string; points: number;
    transferPenalty: number; isMe: boolean }>;
}
export interface FantasyEntrySquadPick {
  assetId: string; name: string; price: number; position?: FantasyPosition;
  imageUrl?: string | null; clubName?: string | null; clubLogoUrl?: string | null; points?: number; totalPoints?: number;
}
export interface FantasyEntrySquadView {
  contestId: string; entryId: string; managerName: string; managerImageUrl: string | null;
  squadName: string; totalPoints: number; roundId: string; roundName: string; roundStatus: RoundStatus;
  hiddenUntilLock: boolean; selectionMode: FantasySelectionMode; formation: FantasyFormation | null;
  rounds: Array<{ id: string; number: number; name: string; status: RoundStatus; hasSquad: boolean }>;
  squad: {
    id: string; roundId: string; name: string; assetIds: string[]; captainAssetId: string;
    viceCaptainAssetId: string; picks: FantasyEntrySquadPick[]; budgetUsed: number;
    transferPenalty: number; points: number; breakdown: FantasyScoreLine[];
  } | null;
}
export interface FantasyManagerProfile {
  entries: Array<{ entryId: string; contestId: string; contestName: string; tournamentName: string;
    name: string; points: number; status: ContestStatus }>;
  transfers: Array<{ id: string; contestId: string; roundId: string; outgoingAssetIds: string[];
    incomingAssetIds: string[]; penalty: number; createdAt: string }>;
}
export interface FantasyConfig {
  enabled: boolean; virtualCurrency: true; rules: FantasyRules;
  manageableTournaments?: Array<{ id: string; name: string; mode: 'SOLO' | 'DUO' | 'TEAM' }>;
  manageableContests?: Array<{ id: string; name: string; status: ContestStatus; tournamentId: string; tournamentName: string }>;
}
export interface SquadInput {
  roundId: string; name: string; assetIds: string[]; captainAssetId: string;
  viceCaptainAssetId: string; expectedRevision: number;
}
export async function fantasyRead<T>(path: string, signal?: AbortSignal): Promise<T> {
  const result = await authenticatedRequest<{ data: T }>(`/fantasy${path}`, { signal });
  return result.data;
}
export async function fantasyWrite<T>(path: string, body: unknown, method = 'POST'): Promise<T> {
  const result = await authenticatedRequest<{ data: T }>(`/fantasy${path}`, {
    method, body: JSON.stringify(body),
  });
  return result.data;
}
export function fantasyDate(value: string | null): string {
  return value ? new Date(value).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }) : 'To be announced';
}
export function fantasyPoints(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
}
export function cadenceLabel(cadence?: FantasyTransferCadence): string {
  if (cadence === 'EVERY_5_ROUNDS') return 'Every 5 rounds';
  if (cadence === 'EVERY_ROUND') return 'Every round';
  return 'Weekly once (7d)';
}
export function roundModeLabel(mode?: FantasyRoundMode): string {
  if (mode === 'CONTINUOUS_WEEKLY') return 'Weekly auto-scoring';
  if (mode === 'PER_MATCHDAY') return 'Auto per matchday';
  return 'Manual rounds';
}
export function fantasyCountdown(targetIso: string | null, now = Date.now()): string | null {
  if (!targetIso) return null;
  const diff = new Date(targetIso).getTime() - now;
  if (!Number.isFinite(diff) || diff <= 0) return null;
  const mins = Math.ceil(diff / 60_000);
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${mins % 60}m left`;
  return `${mins}m left`;
}
