#!/usr/bin/env bash
# Read-only FC ARENA Fantasy & Tournament invariant checker.
# Runs strictly inside read-only Postgres transactions (PGOPTIONS='-c default_transaction_read_only=on').
# Safe to run on VCL production or isolated staging. Never mutates data, files, or services.
set -euo pipefail

PG_CONTAINER="${PG_CONTAINER:-fc-arena-postgres}"
PG_USER="${PG_USER:-$(docker exec "$PG_CONTAINER" printenv POSTGRES_USER)}"
PG_DB="${PG_DB:-$(docker exec "$PG_CONTAINER" printenv POSTGRES_DB)}"
FAILURES=0
WARNINGS=0

psql_ro() {
  docker exec -e PGOPTIONS='-c default_transaction_read_only=on' "$PG_CONTAINER" \
    psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 -t -A -c "$1"
}

pass() { echo "[PASS] $1"; }
warn() { echo "[WARN] $1"; WARNINGS=$((WARNINGS + 1)); }
fail() { echo "[FAIL] $1"; FAILURES=$((FAILURES + 1)); }

echo "=== FC ARENA Read-Only Invariant Check ==="
echo "Container: $PG_CONTAINER · DB: $PG_DB · UTC: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo ""

# 1. Multiple OPEN rounds in the same contest
MULTI_OPEN="$(psql_ro "
  SELECT c.name || ' (' || COUNT(*) || ')'
  FROM fantasy_rounds r JOIN fantasy_contests c ON c.id = r.\"contestId\"
  WHERE r.status = 'OPEN'
  GROUP BY c.name HAVING COUNT(*) > 1;
")"
if [ -n "$MULTI_OPEN" ]; then
  fail "Multiple OPEN rounds in same contest: $MULTI_OPEN"
else
  pass "At most 1 OPEN round per contest"
fi

# 2. Duplicate fixtures across Fantasy rounds
DUP_FX="$(psql_ro "
  SELECT c.name || ' fx=' || rf.\"fixtureId\" || ' rounds=' || string_agg(r.number::text, ',' ORDER BY r.number)
  FROM fantasy_round_fixtures rf
  JOIN fantasy_rounds r ON r.id = rf.\"roundId\"
  JOIN fantasy_contests c ON c.id = r.\"contestId\"
  GROUP BY c.name, rf.\"fixtureId\" HAVING COUNT(*) > 1;
")"
if [ -n "$DUP_FX" ]; then
  fail "Duplicate fixtures across Fantasy rounds: $DUP_FX"
else
  pass "Zero duplicate fixtures across Fantasy rounds"
fi

# 3. Completed fixtures missing match records
MISSING_MATCH="$(psql_ro "
  SELECT COUNT(*)
  FROM fixtures f LEFT JOIN matches m ON m.\"fixtureId\" = f.id
  WHERE f.status = 'COMPLETED' AND m.id IS NULL;
")"
if [ "$MISSING_MATCH" != "0" ]; then
  fail "Completed fixtures missing match row: $MISSING_MATCH"
else
  pass "All completed fixtures have match rows"
fi

# 4. Null points / null breakdowns across active & historical squads
NULL_SCORES="$(psql_ro "
  SELECT COUNT(*) FILTER (WHERE s.points IS NULL) || ',' || COUNT(*) FILTER (WHERE s.breakdown IS NULL)
  FROM fantasy_squads s
  JOIN fantasy_rounds r ON r.id = s.\"roundId\"
  WHERE r.status IN ('OPEN', 'LOCKED', 'FINALIZED');
")"
if [ "$NULL_SCORES" != "0,0" ]; then
  fail "Squads with NULL points/breakdown: $NULL_SCORES"
else
  pass "Zero NULL points or breakdowns across OPEN/LOCKED/FINALIZED rounds"
fi

# 5. Round timestamp ordering (informational warnings for historical auto-rounds)
BAD_ORDER="$(psql_ro "
  WITH ordered AS (
    SELECT c.name, r.number, r.status,
      COALESCE(r.\"lockedAt\", r.\"deadlineAt\") AS eff_ts,
      LAG(r.number) OVER (PARTITION BY r.\"contestId\" ORDER BY r.number) AS prev_num,
      LAG(COALESCE(r.\"lockedAt\", r.\"deadlineAt\")) OVER (PARTITION BY r.\"contestId\" ORDER BY r.number) AS prev_eff,
      LAG(r.\"deadlineAt\") OVER (PARTITION BY r.\"contestId\" ORDER BY r.number) AS prev_dl,
      r.\"deadlineAt\"
    FROM fantasy_rounds r JOIN fantasy_contests c ON c.id = r.\"contestId\"
  )
  SELECT name || ' MD ' || prev_num || '->' || number || ' (' || status || ', prev_dl=' || prev_dl || ', dl=' || \"deadlineAt\" || ')'
  FROM ordered
  WHERE prev_num IS NOT NULL AND (eff_ts <= prev_eff OR \"deadlineAt\" <= prev_dl)
  ORDER BY name, number;
")"
if [ -n "$BAD_ORDER" ]; then
  warn "Round timestamp anomalies (historical/auto-round check):"
  echo "$BAD_ORDER" | sed 's/^/  - /'
else
  pass "All round deadlines and lock times are strictly increasing"
fi

# 6. Market price spread & feasibility (OPEN/DRAFT rounds in PLAYERS mode)
MARKET_ROWS="$(psql_ro "
  SELECT c.name || '|' || r.number || '|' || c.budget || '|' || r.\"squadSize\" || '|' ||
    COUNT(*) || '|' || MIN((p->>'price')::int) || '|' || MAX((p->>'price')::int) || '|' ||
    ROUND(AVG((p->>'price')::numeric), 2) || '|' ||
    COUNT(*) FILTER (WHERE (p->>'price')::int <= 9) || '|' ||
    COUNT(*) FILTER (WHERE p->>'position' IS NULL OR p->>'position' = '')
  FROM fantasy_rounds r
  JOIN fantasy_contests c ON c.id = r.\"contestId\"
  JOIN fantasy_valuations v ON v.\"roundId\" = r.id
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(v.stats->'players', '[]'::jsonb)) p
  WHERE r.status IN ('OPEN', 'DRAFT') AND c.rules->>'selectionMode' = 'PLAYERS'
  GROUP BY c.name, r.number, c.budget, r.\"squadSize\"
  ORDER BY c.name, r.number;
")"
if [ -n "$MARKET_ROWS" ]; then
  while IFS='|' read -r name num budget sq players minp maxp avgp le9m nopos; do
    if [ "$nopos" != "0" ]; then
      warn "$name R$num: $nopos player(s) missing position"
    fi
    if [ "$le9m" = "0" ] && [ "$budget" -le 100 ]; then
      warn "$name R$num: overpriced market (${minp}M-${maxp}M, avg ${avgp}M, 0 players <= 9M)"
    else
      pass "$name R$num market: $players players, ${minp}M-${maxp}M, avg ${avgp}M, $le9m budget picks <= 9M"
    fi
  done <<< "$MARKET_ROWS"
fi

# 7. Open-round squad integrity (PLAYERS mode)
SQUAD_ROWS="$(psql_ro "
  WITH open_r AS (
    SELECT r.id AS round_id, c.name, r.number, c.budget, r.\"squadSize\",
      (c.rules->>'enforcePositions') = 'true' AS pos_enforced,
      COALESCE((c.rules->>'maxPlayersPerClub')::int, 0) AS club_cap
    FROM fantasy_rounds r JOIN fantasy_contests c ON c.id = r.\"contestId\"
    WHERE r.status = 'OPEN' AND c.rules->>'selectionMode' = 'PLAYERS'
  ),
  pmap AS (
    SELECT v.\"roundId\", p->>'userId' AS uid, (p->>'price')::int AS price,
      p->>'position' AS pos, COALESCE((p->>'available')::boolean, true) AS avail,
      v.\"assetId\"::text AS club_id
    FROM fantasy_valuations v JOIN open_r ON open_r.round_id = v.\"roundId\"
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(v.stats->'players', '[]'::jsonb)) p
  )
  SELECT o.name || '|' || o.number || '|' || COUNT(*) || '|' ||
    COUNT(*) FILTER (WHERE bad_size) || '|' ||
    COUNT(*) FILTER (WHERE bad_cap) || '|' ||
    COUNT(*) FILTER (WHERE missing_pick) || '|' ||
    COUNT(*) FILTER (WHERE eff_cost > o.budget) || '|' ||
    COUNT(*) FILTER (WHERE club_over) || '|' ||
    COUNT(*) FILTER (WHERE bad_pos)
  FROM (
    SELECT s.\"roundId\", s.id,
      jsonb_array_length(s.picks) <> o.\"squadSize\" AS bad_size,
      (s.\"captainAssetId\" IS NULL OR s.\"viceCaptainAssetId\" IS NULL OR s.\"captainAssetId\" = s.\"viceCaptainAssetId\"
        OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s.picks) x WHERE x->>'assetId' = s.\"captainAssetId\"::text)
        OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s.picks) x WHERE x->>'assetId' = s.\"viceCaptainAssetId\"::text)
      ) AS bad_cap,
      EXISTS (
        SELECT 1 FROM jsonb_array_elements(s.picks) x
        LEFT JOIN pmap pm ON pm.\"roundId\" = s.\"roundId\" AND pm.uid = x->>'assetId'
        WHERE pm.uid IS NULL OR pm.avail = false
      ) AS missing_pick,
      (SELECT COALESCE(SUM(LEAST(COALESCE(pm.price, (x->>'price')::int), (x->>'price')::int)), 0)
       FROM jsonb_array_elements(s.picks) x
       LEFT JOIN pmap pm ON pm.\"roundId\" = s.\"roundId\" AND pm.uid = x->>'assetId') AS eff_cost,
      (o.club_cap > 0 AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(s.picks) x
        JOIN pmap pm ON pm.\"roundId\" = s.\"roundId\" AND pm.uid = x->>'assetId'
        GROUP BY pm.club_id HAVING COUNT(*) > o.club_cap
      )) AS club_over,
      (o.pos_enforced AND o.\"squadSize\" = 7 AND (
        (SELECT COUNT(*) FROM jsonb_array_elements(s.picks) x JOIN pmap pm ON pm.\"roundId\" = s.\"roundId\" AND pm.uid = x->>'assetId' WHERE pm.pos = 'GK') <> 1 OR
        (SELECT COUNT(*) FROM jsonb_array_elements(s.picks) x JOIN pmap pm ON pm.\"roundId\" = s.\"roundId\" AND pm.uid = x->>'assetId' WHERE pm.pos = 'DEF') NOT BETWEEN 1 AND 3 OR
        (SELECT COUNT(*) FROM jsonb_array_elements(s.picks) x JOIN pmap pm ON pm.\"roundId\" = s.\"roundId\" AND pm.uid = x->>'assetId' WHERE pm.pos = 'MID') NOT BETWEEN 1 AND 3 OR
        (SELECT COUNT(*) FROM jsonb_array_elements(s.picks) x JOIN pmap pm ON pm.\"roundId\" = s.\"roundId\" AND pm.uid = x->>'assetId' WHERE pm.pos = 'FWD') NOT BETWEEN 1 AND 3
      )) AS bad_pos
    FROM fantasy_squads s JOIN open_r o ON o.round_id = s.\"roundId\"
  ) sub JOIN open_r o ON o.round_id = sub.\"roundId\"
  GROUP BY o.name, o.number;
")"
if [ -n "$SQUAD_ROWS" ]; then
  while IFS='|' read -r name num total badsz badcap missing overbud overclub badpos; do
    if [ "$badsz" != "0" ] || [ "$badcap" != "0" ] || [ "$overbud" != "0" ]; then
      fail "$name R$num squads ($total): bad_size=$badsz bad_armband=$badcap over_budget=$overbud"
    else
      pass "$name R$num squads ($total): size/armband/budget clean"
    fi
    if [ "$missing" != "0" ] || [ "$overclub" != "0" ] || [ "$badpos" != "0" ]; then
      warn "$name R$num carryover/rule warnings: unavailable_pick=$missing over_club_cap=$overclub formation_mismatch=$badpos"
    fi
  done <<< "$SQUAD_ROWS"
fi

# 8. Recent API severe errors (last 24h, if systemd units exist)
if command -v journalctl >/dev/null 2>&1; then
  ERR_CNT="$(journalctl -u fcarena-api.service -u fcarena-api-secondary.service --since '24 hours ago' --no-pager 2>/dev/null \
    | grep -icE 'unhandled|ECONN|PrismaClient|TypeError|ReferenceError' || true)"
  if [ "$ERR_CNT" != "0" ]; then
    warn "API journal severe error lines (24h): $ERR_CNT"
  else
    pass "Zero severe API journal errors in last 24h"
  fi
fi

echo ""
echo "SUMMARY: FAILURES=$FAILURES WARNINGS=$WARNINGS"
if [ "$FAILURES" -gt 0 ]; then
  exit 1
fi
