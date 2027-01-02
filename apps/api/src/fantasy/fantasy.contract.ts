/** All budget/price values are virtual millions. All points are human-readable points. */
export type ContestStatus = 'DRAFT' | 'OPEN' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
export type RoundStatus = 'DRAFT' | 'OPEN' | 'LOCKED' | 'FINALIZED';
export type FantasyTransferCadence = 'WEEKLY' | 'EVERY_5_ROUNDS' | 'EVERY_ROUND';
export type FantasySelectionMode = 'PLAYERS' | 'REGISTRATIONS';
export type FantasyRoundMode = 'MANUAL' | 'PER_MATCHDAY' | 'CONTINUOUS_WEEKLY';
export type FantasyWeeklyWindowMode = 'ROLLING' | 'FIXED_24H';
export type FantasyPosition = 'GK' | 'DEF' | 'MID' | 'FWD';
export type FantasyFormation = Record<FantasyPosition, { min: number; max: number }>;
export interface FantasyRules {
  version: 'arena-v1'; completed: number; win: number; draw: number; goal: number;
  cleanSheet: number; scoringBonus: number; concededPenalty: number; captainMultiplier: number;
  normalization: 'AVERAGE_PER_FIXTURE'; duo: 'AVERAGE_INDIVIDUAL_PLUS_AGGREGATE';
  transferCadence?: FantasyTransferCadence; transferIntervalDays?: number; transferIntervalRounds?: number;
  allowAdminParticipation?: boolean; allowLateJoin?: boolean; allowPreFixtureRounds?: boolean;
  autoCreateRounds?: FantasyRoundMode;
  weeklyWindowMode?: FantasyWeeklyWindowMode;
  selectionMode?: FantasySelectionMode;
  enforcePositions?: boolean;
  maxPlayersPerClub?: number;
  playerPositions?: Record<string, FantasyPosition>;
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
  viceCaptainAssetId: string; picks: Array<{ assetId: string; name: string; price: number }>;
  budgetUsed: number; revision: number; transfersUsed: number; freeTransfersRemaining: number;
  transferPenalty: number; points: number; locked: boolean; breakdown: FantasyScoreLine[];
}
export interface FantasyContestCard {
  id: string; tournamentId: string; name: string; status: ContestStatus; mode: 'SOLO' | 'DUO' | 'TEAM';
  tournamentName: string; tournamentLogoUrl: string | null; leagueName: string; budget: number;
  squadSize: number; managerCount: number; currentRound: FantasyRoundView | null; joined: boolean;
  transferCadence?: FantasyTransferCadence; selectionMode?: FantasySelectionMode;
  autoCreateRounds?: FantasyRoundMode;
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
// Every endpoint returns {success:true,data:<shape>,error:null}; errors use the existing API envelope.
// GET /fantasy/config => { enabled:boolean, virtualCurrency:true, rules:FantasyRules, manageableTournaments:Array<{id,name,mode}> }
// GET /fantasy/contests => { contests:FantasyContestCard[] }
// GET /fantasy/me => FantasyManagerProfile
// GET /fantasy/contests/:id => FantasyContestDetail
// GET /fantasy/contests/:id/leaderboard?roundId=<uuid> => FantasyLeaderboard (top 200)
// PUT /fantasy/contests/:id/squad {roundId,name,assetIds,captainAssetId,viceCaptainAssetId,expectedRevision:number}
//   => { squad:FantasySquadView }; first save joins; expectedRevision=0 for new round squad.
// POST /fantasy/contests/:id/squad/preview => same request, {budgetUsed,transfersUsed,freeTransfersRemaining,transferPenalty,outgoingAssetIds,incomingAssetIds}
// POST /fantasy/tournaments/:tournamentId/contest {name?,budget?,squadSize?,freeTransfers?,transferPenalty?}
//   => {contestId:string}; settings/scoring freeze when contest opens.
// POST /fantasy/contests/:id/rounds {name,deadlineAt:ISO,fixtureIds:string[],squadSize?:number} => {roundId:string}
// PATCH /fantasy/contests/:id/rounds/:roundId {name?,deadlineAt?,fixtureIds?,squadSize?} => {roundId:string}; DRAFT only.
// POST /fantasy/contests/:id/actions {action:'OPEN'|'PAUSE'|'RESUME'|'COMPLETE'|'CANCEL',reason?:string}
// POST /fantasy/contests/:id/rounds/:roundId/actions {action:'OPEN'|'LOCK'|'FINALIZE'|'RECALCULATE',reason?:string}
//   actions => {contestId:string} / {roundId:string}
// GET /fantasy/contests/:id/audit => { events:Array<{id,action,actorName,createdAt,metadata}> }
