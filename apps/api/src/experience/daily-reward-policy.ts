import { BadRequestException } from '@nestjs/common';

export const DAILY_REWARD_POLICY = {
  dailyCoins: 10,
  bonusEvery: 7,
  bonusCoins: 30,
  timeZone: 'Asia/Kolkata',
  version: 1,
} as const;

export type CosmeticRarity = 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY';
export type CosmeticKind = 'BACKGROUND' | 'BADGE';

export interface RewardCosmeticItem {
  id: string;
  name: string;
  kind: CosmeticKind;
  rarity: CosmeticRarity;
  price: number;
  description: string;
  palette: readonly [string, string];
  accent: string;
  featured: boolean;
}

/**
 * 100% original, copyright-safe FC ARENA store cosmetics.
 * Keep every ID <= 32 chars to match PlayerRewardWallet VarChar(32) columns.
 * Existing IDs (MIDNIGHT_GRID, ROYAL_STRIPE, ARENA_SPARK) are preserved intact.
 */
export const REWARD_COSMETICS: readonly RewardCosmeticItem[] = [
  {
    id: 'MIDNIGHT_GRID',
    name: 'Midnight Grid',
    kind: 'BACKGROUND',
    rarity: 'COMMON',
    price: 70,
    description: 'A blue stadium grid for your player card.',
    palette: ['#102b4a', '#080f1b'],
    accent: '#84b8ff',
    featured: false,
  },
  {
    id: 'CARBON_PITCH',
    name: 'Carbon Pitch',
    kind: 'BACKGROUND',
    rarity: 'COMMON',
    price: 80,
    description: 'Matte tactical slate with crisp pitch markings.',
    palette: ['#212731', '#0c1016'],
    accent: '#94a3b8',
    featured: false,
  },
  {
    id: 'EMERALD_DERBY',
    name: 'Emerald Derby',
    kind: 'BACKGROUND',
    rarity: 'COMMON',
    price: 90,
    description: 'Floodlit deep emerald turf for matchday pride.',
    palette: ['#0f3b2c', '#071711'],
    accent: '#6ee7b7',
    featured: false,
  },
  {
    id: 'ROYAL_STRIPE',
    name: 'Royal Stripe',
    kind: 'BACKGROUND',
    rarity: 'RARE',
    price: 100,
    description: 'A plum and gold edition of your player card.',
    palette: ['#42203c', '#160f24'],
    accent: '#d5ac66',
    featured: true,
  },
  {
    id: 'FLOODLIGHT_SILVER',
    name: 'Floodlight Silver',
    kind: 'BACKGROUND',
    rarity: 'RARE',
    price: 140,
    description: 'Metallic stadium steel bathed in crisp match lights.',
    palette: ['#2d3848', '#101620'],
    accent: '#cbd5e1',
    featured: false,
  },
  {
    id: 'MIDNIGHT_EUROPE',
    name: 'Midnight European',
    kind: 'BACKGROUND',
    rarity: 'RARE',
    price: 180,
    description: 'Deep sapphire night fixtures under cold arena skies.',
    palette: ['#112255', '#060c1f'],
    accent: '#7dd3fc',
    featured: true,
  },
  {
    id: 'SOLAR_STRIKE',
    name: 'Solar Strike',
    kind: 'BACKGROUND',
    rarity: 'RARE',
    price: 180,
    description: 'Warm amber sunset tones across a dark stadium frame.',
    palette: ['#4a2310', '#160b07'],
    accent: '#fbbf24',
    featured: false,
  },
  {
    id: 'NEON_TURF',
    name: 'Neon Turf',
    kind: 'BACKGROUND',
    rarity: 'EPIC',
    price: 260,
    description: 'Electric teal accents built for late-night knockouts.',
    palette: ['#0c3b46', '#06141a'],
    accent: '#2dd4bf',
    featured: false,
  },
  {
    id: 'OBSIDIAN_CROWN',
    name: 'Obsidian Crown',
    kind: 'BACKGROUND',
    rarity: 'EPIC',
    price: 300,
    description: 'Stealth obsidian base framed with brushed champagne.',
    palette: ['#1d1a16', '#08080a'],
    accent: '#e8c77b',
    featured: true,
  },
  {
    id: 'ROYAL_GOLD_FOIL',
    name: 'Royal Gold Foil',
    kind: 'BACKGROUND',
    rarity: 'LEGENDARY',
    price: 450,
    description: 'Signature collector foil edition crafted for top grinders.',
    palette: ['#3d2c10', '#0c0905'],
    accent: '#f6ce7a',
    featured: true,
  },
  {
    id: 'AURORA_STADIUM',
    name: 'Aurora Stadium',
    kind: 'BACKGROUND',
    rarity: 'LEGENDARY',
    price: 500,
    description: 'Luminous indigo-to-cyan night arena horizon.',
    palette: ['#17274d', '#091f26'],
    accent: '#a5f3fc',
    featured: false,
  },
  {
    id: 'ARENA_SPARK',
    name: 'Arena Spark',
    kind: 'BADGE',
    rarity: 'COMMON',
    price: 50,
    description: 'A decorative spark badge on your player card.',
    palette: ['#292344', '#141122'],
    accent: '#f4d68a',
    featured: false,
  },
  {
    id: 'PLAYMAKER',
    name: 'Playmaker',
    kind: 'BADGE',
    rarity: 'COMMON',
    price: 60,
    description: 'Clean creator emblem for players who control the tempo.',
    palette: ['#173244', '#0c1b26'],
    accent: '#7dd3fc',
    featured: false,
  },
  {
    id: 'CLINICAL_FINISHER',
    name: 'Clinical Finisher',
    kind: 'BADGE',
    rarity: 'RARE',
    price: 120,
    description: 'Amber striker crest for fearless scorers.',
    palette: ['#3f2213', '#1a0e09'],
    accent: '#fbbf24',
    featured: false,
  },
  {
    id: 'IRON_WALL',
    name: 'Iron Wall',
    kind: 'BADGE',
    rarity: 'RARE',
    price: 120,
    description: 'Silver defensive mark for clean-sheet specialists.',
    palette: ['#273242', '#10161e'],
    accent: '#e2e8f0',
    featured: false,
  },
  {
    id: 'DERBY_KING',
    name: 'Derby King',
    kind: 'BADGE',
    rarity: 'EPIC',
    price: 220,
    description: 'Signature emerald-gold crest reserved for big-match players.',
    palette: ['#12352c', '#091a16'],
    accent: '#f6ce7a',
    featured: true,
  },
];

/**
 * Earned-only Trophy Prestige cosmetics. NEVER included in REWARD_COSMETICS
 * so purchase endpoints strictly reject buying them with Arena Coins.
 */
export const PRESTIGE_COSMETICS = [
  {
    id: 'PRESTIGE_GOLD',
    name: '24K Arena Gold',
    kind: 'BACKGROUND' as const,
    rarity: 'LEGENDARY' as const,
    earnedOnly: true as const,
    requirement: 'Win a Ballon season (#1) or Best Player honour.',
    description: 'Unbuyable winner-only gold collector card awarded purely on merit.',
    palette: ['#4d3812', '#120c04'] as const,
    accent: '#f6d272',
  },
] as const;

export const DAY_MS = 86_400_000;
const IST = 330 * 60_000;
export const dayKey = (value: Date) => value.toISOString().slice(0, 10);
export function rewardDay(now: Date) {
  return dayKey(new Date(now.getTime() + IST));
}
export function rewardWindow(now: Date, month?: string) {
  const today = rewardDay(now),
    selected = month ?? today.slice(0, 7);
  if (!/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(selected) || selected > today.slice(0, 7)) {
    throw new BadRequestException('Choose a valid current or past month.');
  }
  const [year, number] = selected.split('-').map(Number);
  return {
    today,
    month: selected,
    startsAt: new Date(Date.UTC(year, number - 1, 1)),
    endsAt: new Date(Date.UTC(year, number, 1)),
    nextResetAt: new Date(Date.parse(today + 'T00:00:00Z') - IST + DAY_MS).toISOString(),
  };
}
export function claimStreak(lastDay: string | null, previous: number, today: string) {
  const yesterday = dayKey(new Date(Date.parse(today + 'T00:00:00Z') - DAY_MS));
  return lastDay === yesterday ? previous + 1 : 1;
}
export function rewardFor(streak: number) {
  const bonusCoins = streak > 0 && streak % DAILY_REWARD_POLICY.bonusEvery === 0 ? DAILY_REWARD_POLICY.bonusCoins : 0;
  return {
    baseCoins: DAILY_REWARD_POLICY.dailyCoins,
    bonusCoins,
    totalCoins: DAILY_REWARD_POLICY.dailyCoins + bonusCoins,
  };
}
export function cosmeticSelection(
  background?: string | null,
  badge?: string | null,
  canEquipPrestigeGold = false,
) {
  const validBackground =
    (background === 'PRESTIGE_GOLD' && canEquipPrestigeGold) ||
    REWARD_COSMETICS.some((item) => item.id === background && item.kind === 'BACKGROUND');
  return {
    background: validBackground ? background! : 'CLASSIC',
    badge: REWARD_COSMETICS.some((item) => item.id === badge && item.kind === 'BADGE') ? badge! : null,
  };
}
