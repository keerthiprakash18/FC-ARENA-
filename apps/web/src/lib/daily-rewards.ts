import type { PlayerPrestige } from './player-experience';

export type CosmeticRarity = 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY';
export type CosmeticKind = 'BACKGROUND' | 'BADGE';

export interface StoreCatalogItem {
  id: string;
  name: string;
  description: string;
  kind: CosmeticKind;
  rarity?: CosmeticRarity;
  price: number;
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

export interface DailyRewardsData {
  serverNow: string;
  today: string;
  nextResetAt: string;
  balance: number;
  streak: number;
  longestStreak: number;
  claimedToday: boolean;
  cycleCompleted: number;
  policy: { dailyCoins: number; bonusEvery: number; bonusCoins: number; timeZone: string };
  todayReward: { baseCoins: number; bonusCoins: number; totalCoins: number };
  calendar: { month: string; claims: { day: string; coins: number; bonus: number; streak: number }[] };
  cosmetics: { background: string; badge: string | null };
  prestige?: PlayerPrestige;
  prestigeCatalog?: PrestigeCatalogItem[];
  catalog: StoreCatalogItem[];
  ledger: { id: string; kind: string; delta: number; balanceAfter: number; createdAt: string }[];
  receipt?: { kind: string; alreadyApplied?: boolean; coins?: number; bonus?: number; itemId?: string };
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
  SOLAR_STRIKE: ['#4a2310', '#160b07'],
  NEON_TURF: ['#0c3b46', '#06141a'],
  OBSIDIAN_CROWN: ['#1d1a16', '#08080a'],
  ROYAL_GOLD_FOIL: ['#3d2c10', '#0c0905'],
  AURORA_STADIUM: ['#17274d', '#091f26'],
  PRESTIGE_GOLD: ['#4d3812', '#120c04'],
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
};

const BADGE_LABELS: Record<string, string> = {
  ARENA_SPARK: 'Arena Spark',
  PLAYMAKER: 'Playmaker',
  CLINICAL_FINISHER: 'Clinical Finisher',
  IRON_WALL: 'Iron Wall',
  DERBY_KING: 'Derby King',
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

export function cosmeticGlyph(id?: string | null): string {
  switch (id) {
    case 'PLAYMAKER':
      return '◈';
    case 'CLINICAL_FINISHER':
      return '⚡';
    case 'IRON_WALL':
      return '⛨';
    case 'DERBY_KING':
      return '♛';
    case 'PRESTIGE_GOLD':
      return '♛';
    case 'ARENA_SPARK':
      return '✦';
    default:
      return 'FC';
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
