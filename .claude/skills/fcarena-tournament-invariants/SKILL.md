---
name: fcarena-tournament-invariants
description: Guardrails for FC ARENA tournaments, standings/GD tie-breakers, DUO/TEAM awards, Fantasy scoring, and zero-risk production releases.
---

# FC ARENA Tournament & Release Invariants

Read `AGENTS.md` before changing API, Prisma, or deployment logic:

1. **Preserve Business Rules**:
   - Never alter standings/GD tie-breakers, match verification, playoff brackets, Ballon d'Or scoring, player XP/profiles, or admin permissions during UI-only PRs.
   - SOLO, DUO, and TEAM tournaments must keep exact verified score-race scoping (`PLAYER` for SOLO/DUO individual records, `TEAM` for aggregate team records).
2. **Fantasy Invariants**:
   - Player positions lock canonically from R1 across all rounds in a contest (`canonicalPlayerPositions`).
   - Budget checks use purchase-price accounting (`ownedPurchasePrices`) so appreciated players never push saved squads negative.
   - Full squads (`picked === squadSize`) never render phantom empty `Add <POS>` slots.
3. **Production Safety**:
   - Never build on VCL production; use `.github/workflows/offhost-build-artifact.yml` and `.github/workflows/manual-offhost-predeploy-readiness.yml`.
   - Never run unreviewed production migrations. Take a fresh encrypted backup + off-host SHA256 copy + isolated PostgreSQL 17 restore proof before every activation.
   - Always activate reversibly via `managed_runtime.py activate`, prune redundant `.tar.gz` and `synthetic-storage` afterward, and verify `web-release`, `api-primary`, `api-secondary`, and live Playwright WebView smoke.
