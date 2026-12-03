# Scoped announcements and notification branding

League administrators publish to their league members and administrators.
Tournament announcements reach approved SOLO/DUO/TEAM players and administrators,
as confirmed by the owner in this chat. Other league members do not receive
tournament announcements. Only super administrators can publish community-wide.

Publication and inbox fan-out share one database transaction. A client request ID
makes retries idempotent; unique notification keys prevent duplicate recipients.
Notification preferences and quiet hours remain effective. Phone delivery rechecks
membership and opt-out settings. The interface says notifications are queued and
does not promise delivery to devices that have disabled notifications.

Announcements have a focused read link, explicit audience selection and labels.
New in-app alerts use the existing FC ARENA logo, polite announcements, a dismiss
control and brief opacity/transform motion with a reduced-motion alternative.
Android uses a monochrome status icon, full-color foreground logo, a separate
announcement channel and the existing logo in background FCM image payloads.
Native resource/manifest improvements require an updated Android app; server image
payloads and the web interface also improve existing installed versions.

## Required two-phase release

1. Deploy PR #238's compatibility runtime after its reviewed enum migration.
   It reads the new notification enum, preserves the new preference, hides private
   scoped posts from its legacy feed and rejects newer scoped publish payloads.
   Its push worker leaves announcement alerts pending because it cannot recheck
   their audience. Existing competition notifications continue normally.
2. Apply the scoped-announcement migration and deploy this feature. Keep the
   compatibility runtime as protected rollback. Never roll back directly to the
   earlier performance runtime after new announcement notifications are written:
   that Prisma client cannot decode the new enum.

Both migrations are additive and require separate owner approval before production
SQL. Existing migration history cannot change. The managed release guard permits
only the two pinned migration hashes, one phase at a time, with private owner
proof, PostgreSQL 17 rehearsal, matching latest off-host recovery proof and exact
production migration ledger. Approval is not inferred from this document.

The status `PUBLISHED_SCOPED` deliberately keeps private posts outside older API
queries for `PUBLISHED`; a database constraint enforces that separation. Existing
community posts retain their status and content.

## Verification

Focused unit tests cover authorization, audience membership, preferences and
payload handling. The PostgreSQL 17 acceptance script exercises real transactions,
SOLO/DUO/TEAM fan-out, rejected publishers, private links, concurrent retry deduplication,
rollback on delivery failure, revoked membership and legacy status constraints.
CI runs it on a fresh disposable database.

Browser acceptance covers 320/390/768/1280 light/dark, publishing, retries, read-only
users, pinned posts, branded alerts, reduced motion and axe. Native unit tests cover
API 24 and 33 notification content, logo, grouping and safe links. Emulator CI
captures a synthetic notification through a debug-only preview activity; the
activity is excluded from release packages.

Migration rehearsal uses production schema definitions and synthetic records.
Full production user-data cloning was rejected by automatic approval review and is
not part of this procedure. Backup/restore health is verified independently.
No test announcement is published to production users.
