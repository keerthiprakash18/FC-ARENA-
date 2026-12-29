-- Milestone 2: Extra cosmetic equip slots and Streak Freeze utility tokens on player_reward_wallets.
-- Strictly additive and backward-compatible with running application releases.
ALTER TABLE "player_reward_wallets"
  ADD COLUMN IF NOT EXISTS "title" VARCHAR(32),
  ADD COLUMN IF NOT EXISTS "shareTheme" VARCHAR(32) NOT NULL DEFAULT 'CLASSIC',
  ADD COLUMN IF NOT EXISTS "chatFlair" VARCHAR(32),
  ADD COLUMN IF NOT EXISTS "pitchTheme" VARCHAR(32) NOT NULL DEFAULT 'CLASSIC',
  ADD COLUMN IF NOT EXISTS "streakFreezes" INTEGER NOT NULL DEFAULT 0;
