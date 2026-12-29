export type PrestigeTier = 'LEGEND' | 'PODIUM' | 'CHAMPION' | 'HONOURED' | 'NONE';

export interface PrestigeBadgeSummary {
  id: string;
  label: string;
  shortLabel: string;
  count: number;
  tone: 'gold' | 'silver' | 'amber' | 'cyan';
}

export interface PlayerPrestige {
  tier: PrestigeTier;
  ballonWins: number;
  ballonPodiums: number;
  championships: number;
  goldenBoots: number;
  goldenGloves: number;
  bestPlayers: number;
  canEquipLegendGold: boolean;
  badges: PrestigeBadgeSummary[];
}

export interface PlayerCosmetics {
  background: string;
  badge: string | null;
  title?: string | null;
  shareTheme?: string;
  chatFlair?: string | null;
  pitchTheme?: string;
}

export interface PlayerExperience {
  cosmetics?: PlayerCosmetics;
  prestige?: PlayerPrestige;
  level: number;
  title: string;
  totalXp: number;
  xpInLevel: number;
  xpToNextLevel: number;
  levelProgress: number;
  nextLevelXp: number;
  frame: string;
  streak: number;
  verifiedMatches: number;
  completedTournaments: number;
  milestones: Array<{ id: string; title: string; detail: string; verifiedMatches: number; progress: number; unlocked: boolean }>;
  frames: { id: string; name: string; level: number; unlocked: boolean }[];
  breakdown: { matchXp: number; tournamentXp: number; missionXp: number };
  week: {
    key: string;
    startsAt?: string;
    endsAt: string;
    verifiedMatches?: number;
    verifiedWins?: number;
    completedMissions: number;
    earnedBonusXp: number;
    missions: {
      id: string;
      title: string;
      description: string;
      target: number;
      progress: number;
      xp: number;
      completed: boolean;
    }[];
  };
  policy: { matchXp: number; tournamentXp: number; note: string };
}

export interface PlayerCardData {
  name: string;
  code: string | null;
  avatar: string | null;
  verified: boolean;
  matches: number;
  wins: number;
  goals: number;
  winRate: number;
}

export type ApiData<T> = { success: boolean; data: T; error: unknown };

export function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}
