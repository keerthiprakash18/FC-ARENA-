-- Milestone 3: Automated FC Mobile Events, Leaks, Rumors & Redeem Codes Hub.
-- Strictly additive new tables; zero changes to existing production tables.

CREATE TABLE IF NOT EXISTS "fc_mobile_items" (
  "id" UUID NOT NULL,
  "sourceHash" VARCHAR(64) NOT NULL,
  "title" VARCHAR(180) NOT NULL,
  "type" VARCHAR(24) NOT NULL,
  "confidence" VARCHAR(16) NOT NULL,
  "status" VARCHAR(16) NOT NULL DEFAULT 'PUBLISHED',
  "summary" VARCHAR(320) NOT NULL,
  "keyRewards" JSONB NOT NULL DEFAULT '[]',
  "redeemCode" VARCHAR(32),
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "sourceLabel" VARCHAR(80) NOT NULL,
  "sourceUrl" VARCHAR(500) NOT NULL,
  "votesWorked" INTEGER NOT NULL DEFAULT 0,
  "votesExpired" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "fc_mobile_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "fc_mobile_items_sourceHash_key" ON "fc_mobile_items"("sourceHash");
CREATE INDEX IF NOT EXISTS "fc_mobile_items_status_type_idx" ON "fc_mobile_items"("status", "type");
CREATE INDEX IF NOT EXISTS "fc_mobile_items_createdAt_idx" ON "fc_mobile_items"("createdAt");

CREATE TABLE IF NOT EXISTS "fc_mobile_item_votes" (
  "itemId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "vote" VARCHAR(16) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fc_mobile_item_votes_pkey" PRIMARY KEY ("itemId", "userId"),
  CONSTRAINT "fc_mobile_item_votes_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "fc_mobile_items"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "fc_mobile_item_votes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "fc_mobile_item_votes_userId_idx" ON "fc_mobile_item_votes"("userId");

CREATE TABLE IF NOT EXISTS "fc_mobile_reminders" (
  "itemId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "notifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fc_mobile_reminders_pkey" PRIMARY KEY ("itemId", "userId"),
  CONSTRAINT "fc_mobile_reminders_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "fc_mobile_items"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "fc_mobile_reminders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "fc_mobile_reminders_notifiedAt_idx" ON "fc_mobile_reminders"("notifiedAt");

CREATE TABLE IF NOT EXISTS "fc_mobile_sync_runs" (
  "id" UUID NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  "status" VARCHAR(16) NOT NULL,
  "fetchedCount" INTEGER NOT NULL DEFAULT 0,
  "publishedCount" INTEGER NOT NULL DEFAULT 0,
  "rejectedCount" INTEGER NOT NULL DEFAULT 0,
  "errorSummary" VARCHAR(500),
  CONSTRAINT "fc_mobile_sync_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "fc_mobile_sync_runs_startedAt_idx" ON "fc_mobile_sync_runs"("startedAt");
