-- League Group Chat & 1-on-1 Direct Messages (Match Chat Phase 2): strictly additive tables.
-- Zero alterations to any existing table, column, enum, or user data.

CREATE TABLE IF NOT EXISTS "league_chat_messages" (
  "id" UUID NOT NULL,
  "leagueId" UUID NOT NULL,
  "senderUserId" UUID NOT NULL,
  "body" VARCHAR(400) NOT NULL,
  "reportedAt" TIMESTAMP(3),
  "reportedByUserId" UUID,
  "reportReason" VARCHAR(240),
  "deletedAt" TIMESTAMP(3),
  "deletedByUserId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "league_chat_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "league_chat_messages_leagueId_fkey" FOREIGN KEY ("leagueId") REFERENCES "leagues"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "league_chat_messages_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "league_chat_messages_deletedByUserId_fkey" FOREIGN KEY ("deletedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "league_chat_messages_reportedByUserId_fkey" FOREIGN KEY ("reportedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "league_chat_messages_leagueId_createdAt_idx" ON "league_chat_messages"("leagueId", "createdAt");
CREATE INDEX IF NOT EXISTS "league_chat_messages_leagueId_senderUserId_createdAt_idx" ON "league_chat_messages"("leagueId", "senderUserId", "createdAt");

CREATE TABLE IF NOT EXISTS "direct_messages" (
  "id" UUID NOT NULL,
  "senderUserId" UUID NOT NULL,
  "recipientUserId" UUID NOT NULL,
  "body" VARCHAR(400) NOT NULL,
  "readAt" TIMESTAMP(3),
  "reportedAt" TIMESTAMP(3),
  "reportedByUserId" UUID,
  "reportReason" VARCHAR(240),
  "deletedAt" TIMESTAMP(3),
  "deletedByUserId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "direct_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "direct_messages_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "direct_messages_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "direct_messages_deletedByUserId_fkey" FOREIGN KEY ("deletedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "direct_messages_reportedByUserId_fkey" FOREIGN KEY ("reportedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "direct_messages_senderUserId_recipientUserId_createdAt_idx" ON "direct_messages"("senderUserId", "recipientUserId", "createdAt");
CREATE INDEX IF NOT EXISTS "direct_messages_recipientUserId_readAt_deletedAt_idx" ON "direct_messages"("recipientUserId", "readAt", "deletedAt");
CREATE INDEX IF NOT EXISTS "direct_messages_recipientUserId_senderUserId_createdAt_idx" ON "direct_messages"("recipientUserId", "senderUserId", "createdAt");
