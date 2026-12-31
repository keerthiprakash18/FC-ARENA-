-- Monthly Event Cup (Phase 1 + Phase 2 + 24h Deadline/Walkover Queue): strictly additive tables.
-- Zero alterations to any existing table, column, enum, or user data.

CREATE TABLE IF NOT EXISTS "event_campaigns" (
  "id" UUID NOT NULL,
  "tournamentId" UUID NOT NULL,
  "createdByUserId" UUID NOT NULL,
  "slug" VARCHAR(80) NOT NULL,
  "editionLabel" VARCHAR(40) NOT NULL,
  "theme" VARCHAR(16) NOT NULL DEFAULT 'TOTS',
  "status" VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
  "slotCap" INTEGER NOT NULL DEFAULT 64,
  "registrationDeadlineAt" TIMESTAMP(3),
  "windowStartHourIst" INTEGER NOT NULL DEFAULT 7,
  "matchWindowHours" INTEGER NOT NULL DEFAULT 24,
  "graceMinutes" INTEGER NOT NULL DEFAULT 15,
  "walkoverScore" INTEGER NOT NULL DEFAULT 3,
  "maxExtensionsPerPlayer" INTEGER NOT NULL DEFAULT 1,
  "firstPrize" VARCHAR(120) NOT NULL DEFAULT 'Star Pass',
  "secondPrize" VARCHAR(120) NOT NULL DEFAULT 'Google Play Redeem Code',
  "topReferrerPrize" VARCHAR(120) NOT NULL DEFAULT 'Mini Code + Exclusive Legend Frame',
  "semiFinalistPerk" VARCHAR(120),
  "safetyNotice" VARCHAR(300) NOT NULL DEFAULT 'Delivered via official redeem code/gift after verification. We never ask for your game password.',
  "disclaimerText" VARCHAR(300) NOT NULL DEFAULT 'Unofficial free-to-play community tournament. Not affiliated with or endorsed by EA Sports.',
  "sponsorEnabled" BOOLEAN NOT NULL DEFAULT false,
  "sponsorName" VARCHAR(80),
  "sponsorUrl" VARCHAR(300),
  "timelineJson" JSONB NOT NULL,
  "popupEnabled" BOOLEAN NOT NULL DEFAULT false,
  "popupVersion" INTEGER NOT NULL DEFAULT 1,
  "bannerImageUrl" VARCHAR(300),
  "winnerName" VARCHAR(120),
  "winnerPlayerCode" VARCHAR(20),
  "finalScoreLabel" VARCHAR(40),
  "prizeRefId" VARCHAR(80),
  "prizeDeliveredAt" TIMESTAMP(3),
  "proofVerifiedAt" TIMESTAMP(3),
  "proofNote" VARCHAR(300),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "event_campaigns_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "event_campaigns_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_campaigns_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "event_campaigns_slotCap_check" CHECK ("slotCap" >= 4 AND "slotCap" <= 1024),
  CONSTRAINT "event_campaigns_windowHour_check" CHECK ("windowStartHourIst" >= 0 AND "windowStartHourIst" <= 23),
  CONSTRAINT "event_campaigns_walkoverScore_check" CHECK ("walkoverScore" >= 1 AND "walkoverScore" <= 10),
  CONSTRAINT "event_campaigns_theme_check" CHECK ("theme" IN ('TOTS', 'TOTY', 'UCL', 'CLASSIC')),
  CONSTRAINT "event_campaigns_status_check" CHECK ("status" IN ('DRAFT', 'OPEN', 'LIVE', 'COMPLETED', 'ARCHIVED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "event_campaigns_tournamentId_key" ON "event_campaigns"("tournamentId");
CREATE UNIQUE INDEX IF NOT EXISTS "event_campaigns_slug_key" ON "event_campaigns"("slug");
CREATE INDEX IF NOT EXISTS "event_campaigns_status_createdAt_idx" ON "event_campaigns"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "event_campaigns_popupEnabled_status_idx" ON "event_campaigns"("popupEnabled", "status");

CREATE TABLE IF NOT EXISTS "event_campaign_entries" (
  "id" UUID NOT NULL,
  "campaignId" UUID NOT NULL,
  "registrationId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'CONFIRMED',
  "slotNumber" INTEGER,
  "waitlistOrder" INTEGER,
  "normalizedGameUid" VARCHAR(100),
  "maskedGameUid" VARCHAR(24),
  "idempotencyKey" VARCHAR(100),
  "noShowCount" INTEGER NOT NULL DEFAULT 0,
  "extensionsUsed" INTEGER NOT NULL DEFAULT 0,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "promotedAt" TIMESTAMP(3),
  "withdrawnAt" TIMESTAMP(3),
  CONSTRAINT "event_campaign_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "event_campaign_entries_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "event_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_entries_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "tournament_registrations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_entries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_entries_status_check" CHECK ("status" IN ('CONFIRMED', 'WAITLISTED', 'WITHDRAWN', 'DISQUALIFIED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "event_campaign_entries_registrationId_key" ON "event_campaign_entries"("registrationId");
CREATE UNIQUE INDEX IF NOT EXISTS "event_campaign_entries_campaignId_userId_key" ON "event_campaign_entries"("campaignId", "userId");
CREATE UNIQUE INDEX IF NOT EXISTS "event_campaign_entries_campaignId_idempotencyKey_key" ON "event_campaign_entries"("campaignId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "event_campaign_entries_campaignId_status_waitlistOrder_idx" ON "event_campaign_entries"("campaignId", "status", "waitlistOrder");
CREATE INDEX IF NOT EXISTS "event_campaign_entries_campaignId_normalizedGameUid_idx" ON "event_campaign_entries"("campaignId", "normalizedGameUid");
CREATE UNIQUE INDEX IF NOT EXISTS "event_campaign_entries_active_uid_idx"
  ON "event_campaign_entries"("campaignId", "normalizedGameUid")
  WHERE "normalizedGameUid" IS NOT NULL AND "status" IN ('CONFIRMED', 'WAITLISTED');

CREATE TABLE IF NOT EXISTS "event_campaign_alert_opt_ins" (
  "id" UUID NOT NULL,
  "campaignId" UUID,
  "userId" UUID NOT NULL,
  "topic" VARCHAR(40) NOT NULL DEFAULT 'NEXT_EVENT_CUP',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "event_campaign_alert_opt_ins_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "event_campaign_alert_opt_ins_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "event_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_alert_opt_ins_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "event_campaign_alert_opt_ins_topic_userId_key" ON "event_campaign_alert_opt_ins"("topic", "userId");
CREATE INDEX IF NOT EXISTS "event_campaign_alert_opt_ins_campaignId_idx" ON "event_campaign_alert_opt_ins"("campaignId");

CREATE TABLE IF NOT EXISTS "event_campaign_referral_flags" (
  "id" UUID NOT NULL,
  "campaignId" UUID NOT NULL,
  "referredUserId" UUID NOT NULL,
  "referrerUserId" UUID,
  "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  "reason" VARCHAR(120),
  "reviewedByUserId" UUID,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "event_campaign_referral_flags_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "event_campaign_referral_flags_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "event_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_referral_flags_referredUserId_fkey" FOREIGN KEY ("referredUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_referral_flags_referrerUserId_fkey" FOREIGN KEY ("referrerUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_referral_flags_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_referral_flags_status_check" CHECK ("status" IN ('PENDING', 'VERIFIED', 'FLAGGED', 'BLOCKED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "event_campaign_referral_flags_campaignId_referredUserId_key" ON "event_campaign_referral_flags"("campaignId", "referredUserId");
CREATE INDEX IF NOT EXISTS "event_campaign_referral_flags_campaignId_status_idx" ON "event_campaign_referral_flags"("campaignId", "status");

CREATE TABLE IF NOT EXISTS "event_campaign_walkover_claims" (
  "id" UUID NOT NULL,
  "campaignId" UUID NOT NULL,
  "matchId" UUID NOT NULL,
  "claimantUserId" UUID NOT NULL,
  "opponentUserId" UUID NOT NULL,
  "kind" VARCHAR(20) NOT NULL DEFAULT 'WALKOVER',
  "reason" VARCHAR(300) NOT NULL,
  "screenshotUrl" VARCHAR(400),
  "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  "decidedByUserId" UUID,
  "decisionNote" VARCHAR(300),
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "event_campaign_walkover_claims_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "event_campaign_walkover_claims_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "event_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_walkover_claims_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_walkover_claims_claimantUserId_fkey" FOREIGN KEY ("claimantUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_walkover_claims_opponentUserId_fkey" FOREIGN KEY ("opponentUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_walkover_claims_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "event_campaign_walkover_claims_kind_check" CHECK ("kind" IN ('WALKOVER', 'EXTENSION')),
  CONSTRAINT "event_campaign_walkover_claims_status_check" CHECK ("status" IN ('PENDING', 'AWARDED_WALKOVER', 'DOUBLE_FORFEIT', 'EXTENDED', 'REJECTED'))
);

CREATE INDEX IF NOT EXISTS "event_campaign_walkover_claims_campaignId_status_createdAt_idx" ON "event_campaign_walkover_claims"("campaignId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "event_campaign_walkover_claims_matchId_claimantUserId_idx" ON "event_campaign_walkover_claims"("matchId", "claimantUserId");
