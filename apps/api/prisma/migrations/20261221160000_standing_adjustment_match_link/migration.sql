-- Additive nullable matchId FK so admins can attach penalties to a specific match
-- or leave NULL for whole-tournament adjustments. Zero rewrite to existing rows.
ALTER TABLE "tournament_standing_adjustments" ADD COLUMN "matchId" UUID;

CREATE INDEX "tournament_standing_adjustments_matchId_idx"
    ON "tournament_standing_adjustments"("matchId");

ALTER TABLE "tournament_standing_adjustments"
    ADD CONSTRAINT "tournament_standing_adjustments_matchId_fkey"
    FOREIGN KEY ("matchId") REFERENCES "matches"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
