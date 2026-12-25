-- Allow referral rewards in the existing Arena Coin ledger without changing or
-- deleting any historical CHECK_IN / COSMETIC_PURCHASE rows.
ALTER TABLE "arena_coin_entries"
  DROP CONSTRAINT "arena_coin_entries_kind_check",
  ADD CONSTRAINT "arena_coin_entries_kind_check"
    CHECK ("kind" IN ('CHECK_IN', 'COSMETIC_PURCHASE', 'REFERRAL_BONUS', 'REFERRAL_WELCOME'));
