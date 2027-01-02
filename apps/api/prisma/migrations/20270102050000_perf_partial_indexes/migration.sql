-- Additive partial indexes targeting hot unread notifications, pending review queues,
-- open match disputes, and canonical APPLY stat-event lookups.
CREATE INDEX IF NOT EXISTS "notifications_userId_unread_eventAt_idx"
  ON "notifications" ("userId", "eventAt" DESC)
  WHERE "readAt" IS NULL;

CREATE INDEX IF NOT EXISTS "result_submissions_pending_matchId_createdAt_idx"
  ON "result_submissions" ("matchId", "createdAt")
  WHERE status = 'PENDING_VERIFICATION';

CREATE INDEX IF NOT EXISTS "match_disputes_open_matchId_createdAt_idx"
  ON "match_disputes" ("matchId", "createdAt")
  WHERE status = 'OPEN';

CREATE INDEX IF NOT EXISTS "match_result_stat_events_matchId_apply_createdAt_idx"
  ON "match_result_stat_events" ("matchId", "createdAt")
  WHERE type = 'APPLY';
