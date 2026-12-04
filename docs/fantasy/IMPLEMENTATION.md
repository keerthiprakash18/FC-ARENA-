# ARENA FANTASY — architecture and implementation decisions

## Scope and product outcome

Free fantasy contests attach to official FC ARENA tournaments. Managers select existing tournament entries, choose captain/vice-captain, save before a tournament-round deadline, and earn points from verified official results. The same account can be a competitor and manager, with self-selection and privileged-result-access restrictions. There are no extra EA FC matches, payments, wagering, cash prizes or redemption.

The owner's current request authorizes an isolated implementation with a first-use guide and polished interactions. Production migration, activation and Android publication remain separately gated by `AGENTS.md`. `FANTASY_ENABLED=false` is the default; disabled navigation and APIs must not query new fantasy tables.

## 1. Existing architecture audit

- `apps/api/prisma/schema.prisma`: Tournament → approved TournamentRegistration → TournamentRegistrationMember is the common SOLO/DUO/TEAM entry model. Fixtures identify home/away registrations and link to Match.
- `apps/api/src/results/results.service.ts`: `confirmResult` commits a confirmed result pointer, APPLY statistics event, standings and advancement in a serializable transaction. Fantasy consumes this source; it does not accept match scores.
- `result-correction.service.ts`: corrections reject/replace an old result and rebuild statistics; reversals clear the confirmed pointer and create REVERSE events. Fantasy replaces derived scores from current canonical state.
- `apps/api/src/disputes/disputes.service.ts`: OPEN disputes do not clear confirmed match status. Fantasy must explicitly exclude OPEN disputes and reconcile both creation and resolution.
- `results/duo-aggregate.ts` and `duo-progress.ts`: modern DUO tournaments have verified individual games. Legacy DUO and TEAM tournaments expose registration-level scores. They do not expose an official tournament-forfeit flag or individual TEAM goals.
- `tournaments/replacement.service.ts` and `results/result-roster.ts`: registration membership can change; APPLY events preserve result-time player IDs. Freeze round membership and do not transfer historical points to replacement players.
- `security/authorization.service.ts`: reuse membership visibility and exact MANAGE_SETTINGS permission, not broad management access. Match officials/result administrators have advance information and cannot compete as fantasy managers in their administered tournament.
- Existing Nest/Prisma/PostgreSQL 17, notification inbox, Next 16/React 19, FC components/theme tokens and Android WebView infrastructure remain the integration surface. Redis match events are transient, so correctness cannot depend on their delivery.

## 2. Feasibility and selectable units

SOLO uses an individual registration; DUO a registered partnership; TEAM a complete registered team. This matches actual opponents and result units without duplicating goals across roster members. Defaults are 100M with 5 SOLO selections or 3 DUO/TEAM selections. The configured round may reduce size before opening when the remaining pool shrinks. At least two eligible units are required for distinct captain/vice-captain; an infeasible pool/budget must prevent opening or saving.

League Wars use separate LeagueWarMatch/result/walkover models and require a dedicated adapter. They are not presented as supported tournament fixtures. Private contests, head-to-head, chips and global cross-tournament contests are later extensions.

## 3. User journey and screen map

`More → Arena Fantasy` and a gated desktop shortcut lead to `/fantasy`. Tournament navigation links to contests filtered by tournament. The hub shows eligible contests, the manager profile/history and help. `/fantasy/[contestId]` combines contest details, squad pitch, player market/scouting, transfers, points/match centre, round/tournament boards, rules and organizer controls. `/fantasy/admin` enables contests for authorized tournaments.

The first-use guide is optional, skippable and replayable. Five steps explain free entry, selecting within budget, captain/vice, deadlines/verified scoring and next-round transfers. Completion is versioned per user on that device. An explicitly labeled SOLO example demonstrates 23 base points × 2 = 46; it is not fabricated account activity. Each real screen retains contextual next-action instructions after the guide is dismissed.

## 4. Lifecycle and state transitions

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> OPEN: Admin validates market and rounds
  OPEN --> PAUSED: Reason recorded
  PAUSED --> OPEN: Resume
  OPEN --> COMPLETED: All rounds settled and finalized
  PAUSED --> CANCELLED
  OPEN --> CANCELLED
  COMPLETED --> COMPLETED: Audited official result correction
```

Rounds progress DRAFT → OPEN → LOCKED → FINALIZED. Opening freezes roster, prices, fixture endpoints and selection opportunity. Only the next sequential round opens after the previous finalizes. The server enforces the deadline inside the same lock/transaction as squad changes; timers and the device clock are not authority. Points remain derived even after completion, so official corrections/disputes can revise historical standings with an audit trail.

## 5. Rounds and exceptional fixtures

Organizers choose eligible fixtures and a deadline before those fixtures start. A fixture belongs to at most one scoring round. Unknown knockout opponents, byes, already-known results and otherwise ineligible fixtures cannot create an open market. Future draft rounds remain organizer-only. Postponed fixtures stay attached to their original fantasy round; cancelled fixtures void both sides' opportunity. Elimination is derived from actual round fixture participation, not an invented registration status. Withdrawals and changed rosters make entries unavailable for new selection; frozen result rosters protect earlier scoring.

## 6. Database schema

Additive tables: FantasyContest, FantasyRound, FantasyRoundFixture, FantasyAsset, FantasyValuation, FantasyEntry, FantasySquad and FantasyTransfer. They reference existing tournament, fixture, registration and user identities. Contest rules are versioned JSON; valuations retain per-round prices/statistics/member IDs; squads retain selected-price and captain snapshots. Unique contest/tournament, round/fixture, manager/contest and entry/round constraints prevent duplicate participation. Points use integer hundredths, prices integer virtual millions.

Existing result, award, standings and player-statistic records remain authoritative. The normal audit log and notification inbox record fantasy revisions; no parallel manual result system is introduced.

## 7. API contracts

The authoritative response types are `apps/api/src/fantasy/fantasy.contract.ts`, mirrored by the focused frontend client. All routes use existing authentication/error envelopes.

- GET `/fantasy/config`, `/contests`, `/me`.
- GET `/fantasy/contests/:id`, `/contests/:id/leaderboard?roundId=`, `/contests/:id/audit`.
- PUT `/fantasy/contests/:id/squad`: round, name, asset IDs, distinct captain/vice and expected revision. The first successful save joins the contest.
- POST `/fantasy/tournaments/:tournamentId/contest`: authorized configuration.
- POST/PATCH contest rounds: named fixture set, deadline and squad size while draft.
- POST contest/round actions: open, pause/resume, lock, finalize, recalculate, complete/cancel with appropriate recorded reasons.

## 8. Scoring and result integration

SOLO: completion +2, win +5/draw +2, goal +3, clean sheet +4, at least three scored +3, at least three conceded −2. Captain doubles; vice takes over only if the captain has no eligible appearance. Penalty shootouts do not become match goals. There is no inferred forfeit score because the canonical tournament data has no confirmed-forfeit field.

Modern DUO averages eligible individual-game contributions and applies the aggregate outcome once; it does not add aggregate goals/clean sheets a second time. TEAM and legacy DUO use verified registration results with clear aggregate-only copy. Normalize by scheduled round opportunities, not raw fixture count or only completed appearances. Pending/disputed fixtures contribute no score; cancelled opportunities are voided consistently.

Confirmation, correction, reversal and dispute changes trigger best-effort post-commit reconciliation. The hook cannot turn an already committed official result into an HTTP failure. Contest detail and leaderboard reads also reconcile, recovering missed hooks. Reconciliation locks the contest and uses a canonical source hash; repeated/concurrent/out-of-order work cannot add points twice or restore an obsolete result. Changed revisions are audited and relevant manager notifications deduplicate by round/revision.

## 9. Valuation and historical records

Use verified same-mode historical performances with roster identity, recent form, win rate, goals/defense and supported opponent context. Shrink low-sample ratings toward a neutral provisional baseline; label provisional entries. Unsupported reliability is not invented. Prices remain within 5M–30M and change by a bounded amount between rounds. Keep historical valuations and show trends, available statistics and upcoming opponents. Recheck squad affordability rather than assuming any set of prices is feasible.

## 10. Transfers

The next round has its own saved squad and market snapshot. Compare replacements with the previous squad, apply the configured free allowance and points penalty, and persist transfer history atomically. Unavailable/eliminated units receive the defined free replacement treatment. Show the exact cost/penalty before saving. Changes to name/captain do not count as player transfers. Revision checks prevent a stale tab overwriting a newer squad.

## 11. Visual and interaction specifications

Primary reference lock is checked-in `DESIGN.md`: navy matchday emphasis, porcelain/neutral surfaces, Geist, theme-aware gold for featured actions/honors, readable tabular numbers and existing FC components. Refero live access was unavailable; its installed craft/motion references and official FPL help informed bounded deadline/captain affordances. No FPL visual identity is copied.

The memorable element is the actual selected squad on a geometric pitch with empty numbered slots. Deadline/budget and the next action remain prominent. Market rows use real names/images, explicit availability and scouting details; absent measurements remain unavailable rather than invented. Motion communicates state: 120ms press, 180ms selection and 220ms guide transition, using transform/opacity. Reduced-motion mode removes nonessential movement. Dialog focus, Escape/Back, keyboard use, 44px controls, forced colors, all supported themes and 320px layout are acceptance requirements.

## 12. Administration and integrity

Only the exact tournament settings permission can enable/configure contests. Rules and round definitions freeze at opening. Recalculation, pause/cancel and finalization are audited, with understandable reasons. Source visibility preserves league membership; only selected public identity/statistic fields may reach fantasy responses. Draft opponents/other managers' unlocked picks and predeadline selection popularity must remain private.

Self/own-team selection checks include frozen and current membership. Privileged score administrators cannot enter their administered tournament. Eligibility is checked on every save, automatic next-round carryover and the actual server round-lock transaction. A manager promoted before lock retains their saved picks but receives no locked scoring squad for that round. Their earlier eligible locked rounds remain historical records; subsequent permission changes do not rewrite eligibility retroactively. Standings include only eligible locked squads. Use existing account/session protections, unique entries, server time and database locks. These controls reduce concrete abuse routes; they do not claim to detect all coordinated match fixing or multi-account behavior.

## 13. Performance and scalability

Bound contest lists, fixtures, market history and leaderboard rows. Reconciliation is per contest with serialized writes and source-hash no-ops. Detail/leaderboard queries share the canonical calculation rather than maintaining independently drifting totals. Higher-scale deployment can add an outbox/worker using the same idempotent reconciler; Redis event arrival is not a correctness requirement. Do not call result-driven points live in-match telemetry.

## 14. Historical simulation and balance

Run deterministic synthetic scenarios and optional authorized historical simulations, comparing fixture-count distributions, DUO/TEAM normalization, captain/vice effects, small-sample prices, cancellation and elimination. Production user records must not be cloned for development. Broader balance tuning requires representative authorized aggregate evidence; `arena-v1` rules remain frozen for an active contest.

## 15. Test and regression strategy

Use pure engine tests, service permission/lifecycle tests, hook failure isolation and disposable PostgreSQL 17 acceptance. Exercise real official confirmation/correction/reversal/dispute methods, concurrent saves/lock, rollback, roster replacement, transfers, budgets, privacy and feature-off behavior. Browser acceptance covers guide skip/finish/replay/back, real connected squad controls, errors/retry, deadlines, points, boards and authorized admin flows across themes/viewports, axe and reduced motion. Preserve existing results, standings, awards, notifications and Android behavior with their established regression suites.

## 16. Migration, rollout and rollback

Build and test off-host. Rehearse only additive migration on an owned empty PostgreSQL 17 test database. The production release requires the reviewed SQL hash, fresh off-host DB/media recovery proof, exact artifact staging, compatible reader/rollback evaluation and separate owner approval. Keep `FANTASY_ENABLED=false` until those gates pass. Disabling the flag hides navigation and stops fantasy actions/queries without deleting history. Native app publication remains separate.

Existing organizer deletion paths first detect whether the optional tables are installed, so source can also run against the pre-Fantasy schema while disabled. Referenced active Fantasy fixtures block destructive reset, preview replacement, playoff rebuild or regrouping with an actionable cancellation instruction. Draft/cancelled fixture associations can be detached and audited without deleting valuation, squad or transfer history. Group edits examine only fixtures being removed; names and surviving fixtures remain editable. Unused draft assets allow normal participant deletion, while archived participation requires withdrawal. The existing explicitly confirmed whole-tournament deletion removes its Fantasy subtree in the same transaction before the existing tournament cascade.

## 17. Delivery phases and MVP boundary

This implementation targets the shared foundation, SOLO/DUO/TEAM tournament core, squad/market/transfers, round/tournament boards, administrator lifecycle, manager history, first-use guide and polished responsive UI. Follow-up modules are League Wars' separate result adapter, private/global/head-to-head contests, chips, dedicated Fantasy XP/achievement integrations and advanced fraud analytics. They must not appear as working features before their own tested implementation.

## 18. Success and verification evidence

Measure completed first squads, guide completion/replay, rejected invalid saves, round-to-round participation and scoring reconciliation latency through existing analytics only when configured. Do not invent engagement metrics. Record actual test outputs, source SHA, PR, migration requirements, screenshots and remaining limitations in the final verification report. A source implementation is not a production deployment.
