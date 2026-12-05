# Fantasy contest management

Organisers with the tournament's `MANAGE_SETTINGS` permission open **Fantasy → Admin centre → Manage contest**. The centre lists existing contests, including completed tournaments, and offers creation only for eligible tournaments without a contest. A supplied tournament link never silently selects a different tournament.

## Available controls

- **Edit draft settings** changes the name, virtual budget, default squad size, free transfers and transfer deduction before publication. Existing draft rounds keep their individually configured size. Published settings are frozen.
- **Delete draft round** removes an unpublished round with no selections, snapshots, transfers or scoring history. Its official fixtures become available for another Fantasy round. Later unpublished rounds are renumbered in order; published history cannot be renumbered.
- **Delete empty contest**, under Contest maintenance, removes unused Fantasy data. It requires the exact contest name, an audit reason and the current admin version. A retained audit event records the removal. The same tournament can receive a new contest afterwards.
- A joined manager, started/locked/scored round or completed contest blocks contest deletion. **Cancel contest** closes selections while retaining managers, saved squads, points and audit history. Cancellation is permanent.

All mutations recheck permissions and state under the existing serializable contest row lock. Concurrent saves, publication, settings changes and deletion cannot acknowledge conflicting outcomes. Existing actions accept an optional admin version for compatibility; the new settings/delete endpoints require it. Editors and confirmations retain the version the organiser actually reviewed, even when a background read refreshes the page. Unsaved values remain available; stale writes return a conflict and require a fresh review. The UI never automatically replays writes.

Deletion operates on Fantasy tables only. Official tournaments, registrations, fixtures, results, standings, player records and media are not deleted. No database schema or migration changes are required.

## Verification

`apps/api/test/fantasy-management.e2e-spec.ts` uses authenticated HTTP and real PostgreSQL to check permissions, validation, stale versions, retained children/history, recreation, draft numbering, feature-off behavior and concurrent mutations. It refuses any database except an explicitly selected loopback `*_test` database.

`apps/android/tests/fantasy-regression.mjs` checks discovery, duplicate creation prevention, settings, typed confirmation, cancel/error/retry behavior, legacy API compatibility, mobile/desktop layout and accessibility. Every API write is intercepted synthetic data; it refuses remote web origins. Existing scoring, guide, squad, transfer and theme regressions remain covered. CI also runs the new management integration suite in the Fantasy acceptance workflow.

These are source acceptance checks, not proof of production deployment. Release SHA, artifact, recovery proof and live verification must be recorded separately.
