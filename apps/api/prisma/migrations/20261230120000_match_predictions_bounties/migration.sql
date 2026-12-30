-- Match Predictions (Pick'em) & Weekly Coin Bounties: strictly additive tables.
-- Zero alterations to any existing table, column, enum, or user data.

CREATE TABLE IF NOT EXISTS "match_predictions" (
  "id" UUID NOT NULL,
  "matchId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "pick" VARCHAR(8) NOT NULL,
  "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  "rewardCoins" INTEGER NOT NULL DEFAULT 0,
  "settledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "match_predictions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "match_predictions_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "match_predictions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "match_predictions_matchId_userId_key" ON "match_predictions"("matchId", "userId");
CREATE INDEX IF NOT EXISTS "match_predictions_userId_status_idx" ON "match_predictions"("userId", "status");
CREATE INDEX IF NOT EXISTS "match_predictions_matchId_status_idx" ON "match_predictions"("matchId", "status");

CREATE TABLE IF NOT EXISTS "coin_bounty_claims" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "weekKey" VARCHAR(10) NOT NULL,
  "bountyKey" VARCHAR(32) NOT NULL,
  "rewardCoins" INTEGER NOT NULL,
  "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "coin_bounty_claims_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "coin_bounty_claims_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "coin_bounty_claims_userId_weekKey_bountyKey_key" ON "coin_bounty_claims"("userId", "weekKey", "bountyKey");
CREATE INDEX IF NOT EXISTS "coin_bounty_claims_weekKey_bountyKey_idx" ON "coin_bounty_claims"("weekKey", "bountyKey");
