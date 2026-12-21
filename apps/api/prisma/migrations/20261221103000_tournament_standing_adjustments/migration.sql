-- Additive table for audited, reversible admin penalty goals and points penalties on tournament standings.
-- Zero modification to existing tables or rows; 100% backward compatible.
CREATE TABLE "tournament_standing_adjustments" (
    "id" UUID NOT NULL,
    "tournamentId" UUID NOT NULL,
    "registrationId" UUID NOT NULL,
    "pointsDelta" INTEGER NOT NULL DEFAULT 0,
    "goalsForDelta" INTEGER NOT NULL DEFAULT 0,
    "goalsAgainstDelta" INTEGER NOT NULL DEFAULT 0,
    "reason" VARCHAR(500) NOT NULL,
    "issuedByUserId" UUID NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" UUID,
    "revocationNote" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tournament_standing_adjustments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "tournament_standing_adjustments_tournamentId_revokedAt_idx"
    ON "tournament_standing_adjustments"("tournamentId", "revokedAt");

CREATE INDEX "tournament_standing_adjustments_registrationId_idx"
    ON "tournament_standing_adjustments"("registrationId");

ALTER TABLE "tournament_standing_adjustments"
    ADD CONSTRAINT "tournament_standing_adjustments_tournamentId_fkey"
    FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tournament_standing_adjustments"
    ADD CONSTRAINT "tournament_standing_adjustments_registrationId_fkey"
    FOREIGN KEY ("registrationId") REFERENCES "tournament_registrations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tournament_standing_adjustments"
    ADD CONSTRAINT "tournament_standing_adjustments_issuedByUserId_fkey"
    FOREIGN KEY ("issuedByUserId") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tournament_standing_adjustments"
    ADD CONSTRAINT "tournament_standing_adjustments_revokedByUserId_fkey"
    FOREIGN KEY ("revokedByUserId") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
