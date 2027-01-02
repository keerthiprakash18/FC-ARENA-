import type { PlayerCosmetics, PlayerPrestige } from './player-experience';

export type CosmeticRarity = 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY';
export type CosmeticKind = 'BACKGROUND' | 'BADGE' | 'TITLE' | 'SHARE_THEME' | 'CHAT_FLAIR' | 'PITCH_THEME';

export interface StoreCatalogItem {
  id: string;
  name: string;
  description: string;
  kind: CosmeticKind;
  rarity?: CosmeticRarity;
  price: number;
  effectivePrice?: number;
  onWeeklyDrop?: boolean;
  palette?: readonly [string, string];
  accent?: string;
  featured?: boolean;
  owned: boolean;
  equipped: boolean;
}

export interface PrestigeCatalogItem {
  id: string;
  name: string;
  kind: CosmeticKind;
  rarity: CosmeticRarity;
  earnedOnly: true;
  requirement: string;
  description: string;
  palette: readonly [string, string];
  accent: string;
  earned: boolean;
  equipped: boolean;
}

export interface WeeklyLimitedDrop {
  itemId: string;
  discountPercent: number;
  active: boolean;
  startsAt: string;
  endsAt: string;
}

export interface DailyRewardsData {
  serverNow: string;
  today: string;
  nextResetAt: string;
  balance: number;
  streak: number;
  longestStreak: number;
  streakFreezes?: number;
  maxStreakFreezes?: number;
  streakFreezePrice?: number;
  claimedToday: boolean;
  cycleCompleted: number;
  policy: { dailyCoins: number; bonusEvery: number; bonusCoins: number; timeZone: string };
  todayReward: { baseCoins: number; bonusCoins: number; totalCoins: number };
  calendar: { month: string; claims: { day: string; coins: number; bonus: number; streak: number }[] };
  cosmetics: PlayerCosmetics;
  prestige?: PlayerPrestige;
  weeklyDrop?: WeeklyLimitedDrop;
  prestigeCatalog?: PrestigeCatalogItem[];
  catalog: StoreCatalogItem[];
  ledger: { id: string; kind: string; delta: number; balanceAfter: number; createdAt: string }[];
  receipt?: { kind: string; alreadyApplied?: boolean; freezeUsed?: boolean; coins?: number; bonus?: number; itemId?: string };
}

export function monthCells(month: string) {
  const [year, number] = month.split('-').map(Number),
    first = new Date(Date.UTC(year, number - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7,
    days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, index) =>
    index >= offset && index < offset + days ? `${month}-${String(index - offset + 1).padStart(2, '0')}` : null,
  );
}

export function adjacentMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

const COSMETIC_PALETTES: Record<string, readonly [string, string]> = {
  CLASSIC: ['#132e37', '#080f1b'],
  MIDNIGHT_GRID: ['#102b4a', '#080f1b'],
  CARBON_PITCH: ['#212731', '#0c1016'],
  EMERALD_DERBY: ['#0f3b2c', '#071711'],
  ROYAL_STRIPE: ['#42203c', '#160f24'],
  FLOODLIGHT_SILVER: ['#2d3848', '#101620'],
  MIDNIGHT_EUROPE: ['#112255', '#060c1f'],
  SOLAR_STRIKE: ['#5c280b', '#1c0b04'],
  NEON_TURF: ['#0c3b46', '#06141a'],
  OBSIDIAN_CROWN: ['#211c15', '#090806'],
  ROYAL_GOLD_FOIL: ['#3f2d0c', '#171005'],
  AURORA_STADIUM: ['#17274d', '#091f26'],
  PRESTIGE_GOLD: ['#533a0e', '#120c03'],
  SHARE_EMERALD_GLOW: ['#0f3b2c', '#061712'],
  SHARE_CARBON_NIGHT: ['#1f242c', '#090c10'],
  SHARE_GOLD_FOIL: ['#422f10', '#140e04'],
};

const COSMETIC_ACCENTS: Record<string, string> = {
  MIDNIGHT_GRID: '#84b8ff',
  CARBON_PITCH: '#94a3b8',
  EMERALD_DERBY: '#6ee7b7',
  ROYAL_STRIPE: '#d5ac66',
  FLOODLIGHT_SILVER: '#cbd5e1',
  MIDNIGHT_EUROPE: '#7dd3fc',
  SOLAR_STRIKE: '#fbbf24',
  NEON_TURF: '#2dd4bf',
  OBSIDIAN_CROWN: '#e8c77b',
  ROYAL_GOLD_FOIL: '#f6ce7a',
  AURORA_STADIUM: '#a5f3fc',
  PRESTIGE_GOLD: '#f6d272',
  SHARE_EMERALD_GLOW: '#6ee7b7',
  SHARE_CARBON_NIGHT: '#cbd5e1',
  SHARE_GOLD_FOIL: '#f6ce7a',
};

const BADGE_LABELS: Record<string, string> = {
  ARENA_SPARK: 'Arena Spark',
  PLAYMAKER: 'Playmaker Crest',
  CLINICAL_FINISHER: 'Clinical Finisher',
  IRON_WALL: 'Iron Wall',
  DERBY_KING: 'Derby King Crest',
};

const TITLE_LABELS: Record<string, string> = {
  TITLE_TACTICIAN: 'Tactician',
  TITLE_PLAYMAKER: 'Playmaker Title',
  TITLE_DERBY_KING: 'Derby King Title',
  TITLE_UNBEATEN: 'Unbeaten',
};

export function cosmeticPalette(id?: string | null): readonly [string, string] {
  return (id && COSMETIC_PALETTES[id]) || COSMETIC_PALETTES.CLASSIC;
}

export function cosmeticAccent(id?: string | null): string | null {
  return (id && COSMETIC_ACCENTS[id]) || null;
}

export function cosmeticBadge(id?: string | null): string | null {
  return (id && BADGE_LABELS[id]) || null;
}

export function cosmeticTitle(id?: string | null): string | null {
  return (id && TITLE_LABELS[id]) || null;
}

export function cosmeticGlyph(id?: string | null): string {
  switch (id) {
    case 'PLAYMAKER':
    case 'TITLE_PLAYMAKER':
      return '◈';
    case 'CLINICAL_FINISHER':
      return '⚡';
    case 'IRON_WALL':
      return '⛨';
    case 'DERBY_KING':
    case 'TITLE_DERBY_KING':
    case 'PRESTIGE_GOLD':
      return '♛';
    case 'TITLE_UNBEATEN':
      return '★';
    case 'TITLE_TACTICIAN':
      return '⌘';
    case 'SHARE_EMERALD_GLOW':
    case 'SHARE_CARBON_NIGHT':
    case 'SHARE_GOLD_FOIL':
      return '▤';
    case 'FLAIR_SKY_GLOW':
    case 'FLAIR_EMERALD_SPARK':
    case 'FLAIR_GOLD_RING':
      return '◎';
    case 'PITCH_NIGHT_VELVET':
    case 'PITCH_CLASSIC_STRIPE':
    case 'PITCH_GOLD_ARENA':
      return '⌑';
    case 'ARENA_SPARK':
      return '✦';
    default:
      return 'FC';
  }
}

export function kindLabel(kind: CosmeticKind): string {
  switch (kind) {
    case 'BACKGROUND':
      return 'Theme';
    case 'BADGE':
      return 'Badge';
    case 'TITLE':
      return 'Title';
    case 'SHARE_THEME':
      return 'Story Style';
    case 'CHAT_FLAIR':
      return 'Chat Flair';
    case 'PITCH_THEME':
      return 'Pitch';
  }
}

export function ledgerKindLabel(kind: string): string {
  switch (kind) {
    case 'CHECK_IN':
      return 'Daily check-in';
    case 'REFERRAL_BONUS':
    case 'REFERRAL_WELCOME':
      return 'Referral bonus';
    case 'MATCH_CONFIRMED':
      return 'Verified match played';
    case 'AWARD_REWARD':
      return 'Competition award';
    case 'BALLON_PODIUM':
      return 'Season podium reward';
    case 'FANTASY_PODIUM':
      return 'Fantasy round podium';
    case 'PERK_PURCHASE':
      return 'Streak Freeze token';
    case 'STREAK_FREEZE_USE':
      return 'Streak Freeze saved streak';
    default:
      return 'Store unlock';
  }
}

export function rarityLabel(rarity?: CosmeticRarity): string {
  switch (rarity) {
    case 'LEGENDARY':
      return 'Legendary';
    case 'EPIC':
      return 'Epic';
    case 'RARE':
      return 'Rare';
    default:
      return 'Classic';
  }
}

export function itemPlacementLabel(kind: CosmeticKind): string {
  switch (kind) {
    case 'BACKGROUND':
    case 'BADGE':
    case 'TITLE':
      return 'Profile · Dashboard · Share';
    case 'SHARE_THEME':
      return 'Share Posters';
    case 'CHAT_FLAIR':
      return 'Talk · Match & League Chat';
    case 'PITCH_THEME':
      return 'Fantasy Pitch';
  }
}

export function cosmeticRarityAccent(rarity?: CosmeticRarity): string {
  switch (rarity) {
    case 'LEGENDARY':
      return '#f6ce7a';
    case 'EPIC':
      return '#e8b85c';
    case 'RARE':
      return '#93c5fd';
    default:
      return '#94a3b8';
  }
}
