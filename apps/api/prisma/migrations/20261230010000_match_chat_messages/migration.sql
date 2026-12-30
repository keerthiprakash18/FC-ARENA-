-- Match Room Chat (Phase 1): strictly additive table for match participants and admins.
-- Zero alterations to any existing table, column, enum, or user data.

CREATE TABLE IF NOT EXISTS "match_chat_messages" (
  "id" UUID NOT NULL,
  "matchId" UUID NOT NULL,
  "senderUserId" UUID NOT NULL,
  "senderSide" VARCHAR(8) NOT NULL,
  "body" VARCHAR(400) NOT NULL,
  "reportedAt" TIMESTAMP(3),
  "reportedByUserId" UUID,
  "reportReason" VARCHAR(240),
  "deletedAt" TIMESTAMP(3),
  "deletedByUserId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "match_chat_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "match_chat_messages_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "match_chat_messages_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "match_chat_messages_deletedByUserId_fkey" FOREIGN KEY ("deletedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "match_chat_messages_reportedByUserId_fkey" FOREIGN KEY ("reportedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "match_chat_messages_matchId_createdAt_idx" ON "match_chat_messages"("matchId", "createdAt");
CREATE INDEX IF NOT EXISTS "match_chat_messages_matchId_senderUserId_createdAt_idx" ON "match_chat_messages"("matchId", "senderUserId", "createdAt");
