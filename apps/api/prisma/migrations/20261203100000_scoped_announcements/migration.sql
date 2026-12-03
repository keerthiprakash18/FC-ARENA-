-- Expand only: existing announcements remain community notices with NULL scope.
-- No historical content, users, matches or notification preferences are rewritten.
ALTER TABLE "announcements"
    ADD COLUMN "leagueId" UUID,
    ADD COLUMN "tournamentId" UUID,
    ADD COLUMN "recipientCount" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "announcements" ADD CONSTRAINT "announcements_leagueId_fkey"
    FOREIGN KEY ("leagueId") REFERENCES "leagues"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_tournamentId_fkey"
    FOREIGN KEY ("tournamentId") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_tournament_scope_check"
    CHECK ("tournamentId" IS NULL OR "leagueId" IS NOT NULL);
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_recipient_count_check"
    CHECK ("recipientCount" >= 0);
-- Legacy API readers request PUBLISHED only. Keep scoped posts outside that
-- status so rolling back cannot expose a tournament notice to the whole app.
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_publication_scope_check"
    CHECK (("status"::text = 'PUBLISHED_SCOPED') = ("leagueId" IS NOT NULL));

CREATE INDEX "announcements_leagueId_publishedAt_idx" ON "announcements"("leagueId", "publishedAt");
CREATE INDEX "announcements_tournamentId_publishedAt_idx" ON "announcements"("tournamentId", "publishedAt");
