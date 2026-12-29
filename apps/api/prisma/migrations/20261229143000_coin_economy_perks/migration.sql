-- Milestone 2: Extra cosmetic equip slots, Streak Freeze utility tokens, and expanded Arena Coin ledger kinds.
-- Strictly additive and backward-compatible with running application releases.
ALTER TABLE "player_reward_wallets"
  ADD COLUMN IF NOT EXISTS "title" VARCHAR(32),
  ADD COLUMN IF NOT EXISTS "shareTheme" VARCHAR(32) NOT NULL DEFAULT 'CLASSIC',
  ADD COLUMN IF NOT EXISTS "chatFlair" VARCHAR(32),
  ADD COLUMN IF NOT EXISTS "pitchTheme" VARCHAR(32) NOT NULL DEFAULT 'CLASSIC',
  ADD COLUMN IF NOT EXISTS "streakFreezes" INTEGER NOT NULL DEFAULT 0 CHECK ("streakFreezes" >= 0);

ALTER TABLE "arena_coin_entries"
  DROP CONSTRAINT IF EXISTS "arena_coin_entries_kind_check",
  ADD CONSTRAINT "arena_coin_entries_kind_check" CHECK (
    "kind" IN (
      'CHECK_IN',
      'COSMETIC_PURCHASE',
      'MATCH_CONFIRMED',
      'AWARD_REWARD',
      'BALLON_PODIUM',
      'FANTASY_PODIUM',
      'PERK_PURCHASE',
      'STREAK_FREEZE_USE'
    )
  ),
  DROP CONSTRAINT IF EXISTS "arena_coin_entries_delta_check",
  ADD CONSTRAINT "arena_coin_entries_delta_check" CHECK (
    "delta" <> 0 OR "kind" = 'STREAK_FREEZE_USE'
  );
