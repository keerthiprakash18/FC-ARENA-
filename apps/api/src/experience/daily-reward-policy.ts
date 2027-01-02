import { BadRequestException } from '@nestjs/common';

export const DAILY_REWARD_POLICY = {
  dailyCoins: 10,
  bonusEvery: 7,
  bonusCoins: 30,
  timeZone: 'Asia/Kolkata',
  version: 2,
} as const;

export type CosmeticRarity = 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY';
export type CosmeticKind = 'BACKGROUND' | 'BADGE' | 'TITLE' | 'SHARE_THEME' | 'CHAT_FLAIR' | 'PITCH_THEME';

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
 * 100% original, copyright-safe FC ARENA store cosmetics (29 items).
 * Every ID is <= 32 chars to match PlayerRewardWallet VarChar(32) columns.
 */
export const REWARD_COSMETICS: readonly RewardCosmeticItem[] = [
  // --- Card Themes (11) ---
  { id: 'MIDNIGHT_GRID', name: 'Midnight Grid', kind: 'BACKGROUND', rarity: 'COMMON', price: 70, description: 'A blue stadium grid for your player card.', palette: ['#102b4a', '#080f1b'], accent: '#84b8ff', featured: false },
  { id: 'CARBON_PITCH', name: 'Carbon Pitch', kind: 'BACKGROUND', rarity: 'COMMON', price: 80, description: 'Matte tactical slate with crisp pitch markings.', palette: ['#212731', '#0c1016'], accent: '#94a3b8', featured: false },
  { id: 'EMERALD_DERBY', name: 'Emerald Derby', kind: 'BACKGROUND', rarity: 'COMMON', price: 90, description: 'Floodlit deep emerald turf for matchday pride.', palette: ['#0f3b2c', '#071711'], accent: '#6ee7b7', featured: false },
  { id: 'ROYAL_STRIPE', name: 'Royal Stripe', kind: 'BACKGROUND', rarity: 'RARE', price: 100, description: 'A plum and gold edition of your player card.', palette: ['#42203c', '#160f24'], accent: '#d5ac66', featured: true },
  { id: 'FLOODLIGHT_SILVER', name: 'Floodlight Silver', kind: 'BACKGROUND', rarity: 'RARE', price: 140, description: 'Metallic stadium steel bathed in crisp match lights.', palette: ['#2d3848', '#101620'], accent: '#cbd5e1', featured: false },
  { id: 'MIDNIGHT_EUROPE', name: 'Midnight European', kind: 'BACKGROUND', rarity: 'RARE', price: 180, description: 'Deep sapphire night fixtures under cold arena skies.', palette: ['#112255', '#060c1f'], accent: '#7dd3fc', featured: true },
  { id: 'SOLAR_STRIKE', name: 'Solar Strike', kind: 'BACKGROUND', rarity: 'RARE', price: 180, description: 'Warm amber sunset tones across a dark stadium frame.', palette: ['#4a2310', '#160b07'], accent: '#fbbf24', featured: false },
  { id: 'NEON_TURF', name: 'Neon Turf', kind: 'BACKGROUND', rarity: 'EPIC', price: 260, description: 'Electric teal accents built for late-night knockouts.', palette: ['#0c3b46', '#06141a'], accent: '#2dd4bf', featured: false },
  { id: 'OBSIDIAN_CROWN', name: 'Obsidian Crown', kind: 'BACKGROUND', rarity: 'EPIC', price: 300, description: 'Matte stealth obsidian framed with champagne gold.', palette: ['#1d1a16', '#08080a'], accent: '#e8c77b', featured: true },
  { id: 'ROYAL_GOLD_FOIL', name: 'Royal Gold Foil', kind: 'BACKGROUND', rarity: 'LEGENDARY', price: 450, description: 'Brushed 24K collector foil crafted for elite competitors.', palette: ['#3d2c10', '#0c0905'], accent: '#f6ce7a', featured: true },
  { id: 'AURORA_STADIUM', name: 'Aurora Stadium', kind: 'BACKGROUND', rarity: 'LEGENDARY', price: 500, description: 'Luminous indigo-to-cyan night arena horizon.', palette: ['#17274d', '#091f26'], accent: '#a5f3fc', featured: false },

  // --- Profile Badges (5) ---
  { id: 'ARENA_SPARK', name: 'Arena Spark', kind: 'BADGE', rarity: 'COMMON', price: 50, description: 'A decorative spark badge on your player card.', palette: ['#292344', '#141122'], accent: '#f4d68a', featured: false },
  { id: 'PLAYMAKER', name: 'Playmaker Crest', kind: 'BADGE', rarity: 'COMMON', price: 60, description: 'Clean creator emblem for players who control the tempo.', palette: ['#173244', '#0c1b26'], accent: '#7dd3fc', featured: false },
  { id: 'CLINICAL_FINISHER', name: 'Clinical Finisher', kind: 'BADGE', rarity: 'RARE', price: 120, description: 'Amber striker crest for fearless scorers.', palette: ['#3f2213', '#1a0e09'], accent: '#fbbf24', featured: false },
  { id: 'IRON_WALL', name: 'Iron Wall', kind: 'BADGE', rarity: 'RARE', price: 120, description: 'Silver defensive mark for clean-sheet specialists.', palette: ['#273242', '#10161e'], accent: '#e2e8f0', featured: false },
  { id: 'DERBY_KING', name: 'Derby King Crest', kind: 'BADGE', rarity: 'EPIC', price: 220, description: 'Signature emerald-gold crest reserved for big-match players.', palette: ['#12352c', '#091a16'], accent: '#f6ce7a', featured: true },

  // --- Custom Profile Titles (4) ---
  { id: 'TITLE_TACTICIAN', name: 'Tactician', kind: 'TITLE', rarity: 'COMMON', price: 120, description: 'Display "Tactician" beneath your name on your player card.', palette: ['#182940', '#0a121d'], accent: '#93c5fd', featured: false },
  { id: 'TITLE_PLAYMAKER', name: 'Playmaker Title', kind: 'TITLE', rarity: 'RARE', price: 150, description: 'Display "Playmaker" as your signature Arena title.', palette: ['#12303c', '#07141a'], accent: '#67e8f9', featured: false },
  { id: 'TITLE_DERBY_KING', name: 'Derby King Title', kind: 'TITLE', rarity: 'EPIC', price: 200, description: 'Display "Derby King" on your profile and shared card.', palette: ['#34250f', '#120d06'], accent: '#fcd34d', featured: true },
  { id: 'TITLE_UNBEATEN', name: 'Unbeaten', kind: 'TITLE', rarity: 'LEGENDARY', price: 300, description: 'Bold collector title tag for fearless competitors.', palette: ['#2b173a', '#110817'], accent: '#e9d5ff', featured: true },

  // --- Share Poster Themes (3) ---
  { id: 'SHARE_EMERALD_GLOW', name: 'Emerald Story', kind: 'SHARE_THEME', rarity: 'COMMON', price: 150, description: 'Deep floodlit emerald palette for downloaded Story cards.', palette: ['#0f3b2c', '#061712'], accent: '#6ee7b7', featured: false },
  { id: 'SHARE_CARBON_NIGHT', name: 'Carbon Night Story', kind: 'SHARE_THEME', rarity: 'RARE', price: 180, description: 'Minimal charcoal match-poster finish built for WhatsApp & IG.', palette: ['#1f242c', '#090c10'], accent: '#cbd5e1', featured: false },
  { id: 'SHARE_GOLD_FOIL', name: 'Gold Foil Story', kind: 'SHARE_THEME', rarity: 'EPIC', price: 250, description: 'Warm brushed-gold border styling for exported cards.', palette: ['#422f10', '#0d0904'], accent: '#f6ce7a', featured: true },

  // --- Arena Talk Chat Flair (3) ---
  { id: 'FLAIR_SKY_GLOW', name: 'Skyline Flair', kind: 'CHAT_FLAIR', rarity: 'COMMON', price: 100, description: 'Subtle sky accent ring beside your name in Arena Talk.', palette: ['#132c46', '#091522'], accent: '#7dd3fc', featured: false },
  { id: 'FLAIR_EMERALD_SPARK', name: 'Emerald Spark Flair', kind: 'CHAT_FLAIR', rarity: 'COMMON', price: 100, description: 'Crisp emerald nameplate spark across Arena Talk posts.', palette: ['#103628', '#061711'], accent: '#34d399', featured: false },
  { id: 'FLAIR_GOLD_RING', name: 'Champagne Flair', kind: 'CHAT_FLAIR', rarity: 'RARE', price: 120, description: 'Refined champagne-gold name highlight in community threads.', palette: ['#3b2d12', '#140f06'], accent: '#f6ce7a', featured: false },

  // --- Fantasy Pitch Themes (3) ---
  { id: 'PITCH_NIGHT_VELVET', name: 'Night Velvet Pitch', kind: 'PITCH_THEME', rarity: 'RARE', price: 150, description: 'Deep moody floodlit turf for your Fantasy squad board.', palette: ['#0c2f24', '#061813'], accent: '#6ee7b7', featured: false },
  { id: 'PITCH_CLASSIC_STRIPE', name: 'Classic Match Stripe', kind: 'PITCH_THEME', rarity: 'RARE', price: 180, description: 'Heritage stadium mowing stripes for your Dream 11 pitch.', palette: ['#16472c', '#0d2b1a'], accent: '#bbf7d0', featured: false },
  { id: 'PITCH_GOLD_ARENA', name: 'Gold Arena Pitch', kind: 'PITCH_THEME', rarity: 'EPIC', price: 250, description: 'Premium dark-gold tactical pitch styling in Arena Fantasy.', palette: ['#2a2c16', '#0e110a'], accent: '#f6ce7a', featured: true },
];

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
  {
    id: 'PRESTIGE_CHAMPION',
    name: "Champion's Crown",
    kind: 'BADGE' as const,
    rarity: 'LEGENDARY' as const,
    earnedOnly: true as const,
    requirement: 'Win an official FC ARENA tournament title.',
    description: 'Imperial sovereign crest unlocked strictly by lifting a trophy.',
    palette: ['#422f0e', '#120c04'] as const,
    accent: '#fbbf24',
  },
  {
    id: 'PRESTIGE_BOOT',
    name: 'Molten Striker Boot',
    kind: 'BADGE' as const,
    rarity: 'EPIC' as const,
    earnedOnly: true as const,
    requirement: 'Finish a tournament as Golden Boot winner.',
    description: 'Forged amber-crimson finisher mark earned by top scorers.',
    palette: ['#4a1f10', '#160904'] as const,
    accent: '#fb923c',
  },
  {
    id: 'PRESTIGE_GLOVE',
    name: 'Glacier Wall Glove',
    kind: 'BADGE' as const,
    rarity: 'EPIC' as const,
    earnedOnly: true as const,
    requirement: 'Finish a tournament as Golden Glove winner.',
    description: 'Crystalline cyan goalkeeper crest reserved for elite defenses.',
    palette: ['#0f3443', '#07151c'] as const,
    accent: '#67e8f9',
  },
  {
    id: 'PRESTIGE_PODIUM',
    name: 'Podium Silver Aura',
    kind: 'BACKGROUND' as const,
    rarity: 'EPIC' as const,
    earnedOnly: true as const,
    requirement: 'Finish top 3 in a locked Ballon season.',
    description: 'Brushed platinum halo celebrating verified season podium finishers.',
    palette: ['#2e3746', '#0f141c'] as const,
    accent: '#e2e8f0',
  },
] as const;

export const RESET_ITEM_IDS = [
  'CLASSIC',
  'NONE_BADGE',
  'NONE_TITLE',
  'CLASSIC_SHARE',
  'NONE_FLAIR',
  'CLASSIC_PITCH',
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

/**
 * Allows a Streak Freeze Token to save a streak when exactly ONE IST day was missed.
 */
export function claimStreakWithFreeze(
  lastDay: string | null,
  previous: number,
  today: string,
  freezesAvailable: number,
): { streak: number; freezeUsed: boolean; missedDay: string | null } {
  const todayMs = Date.parse(today + 'T00:00:00Z');
  const yesterday = dayKey(new Date(todayMs - DAY_MS));
  const twoDaysAgo = dayKey(new Date(todayMs - 2 * DAY_MS));
  if (lastDay === yesterday) {
    return { streak: previous + 1, freezeUsed: false, missedDay: null };
  }
  if (lastDay === twoDaysAgo && previous > 0 && freezesAvailable > 0) {
    return { streak: previous + 1, freezeUsed: true, missedDay: yesterday };
  }
  return { streak: 1, freezeUsed: false, missedDay: null };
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
  extras?: {
    title?: string | null;
    shareTheme?: string | null;
    chatFlair?: string | null;
    pitchTheme?: string | null;
  },
) {
  const has = (id: string | null | undefined, kind: CosmeticKind) =>
    Boolean(id && REWARD_COSMETICS.some((item) => item.id === id && item.kind === kind));
  const validBackground = (background === 'PRESTIGE_GOLD' && canEquipPrestigeGold) || has(background, 'BACKGROUND');
  return {
    background: validBackground ? background! : 'CLASSIC',
    badge: has(badge, 'BADGE') ? badge! : null,
    title: has(extras?.title, 'TITLE') ? extras!.title! : null,
    shareTheme: has(extras?.shareTheme, 'SHARE_THEME') ? extras!.shareTheme! : 'CLASSIC',
    chatFlair: has(extras?.chatFlair, 'CHAT_FLAIR') ? extras!.chatFlair! : null,
    pitchTheme: has(extras?.pitchTheme, 'PITCH_THEME') ? extras!.pitchTheme! : 'CLASSIC',
  };
}
