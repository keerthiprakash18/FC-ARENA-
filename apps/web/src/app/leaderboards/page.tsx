"use client";

import { useEffect, useState } from "react";

import { FcFilterBar, FcShowMoreBar } from "@/components/fc/fc-filter-bar";
import { FcPodiumItem, FcReveal } from "@/components/fc/fc-motion";
import {
  FcCrest,
  FcEmptyState,
  FcErrorState,
  FcPanel,
} from "@/components/fc/fc-ui";
import styles from "./leaderboards.module.css";

import { SecondaryFeaturePage } from "@/components/fc/secondary-feature-page";
import {
  PrestigeCrestRow,
  type CompactPrestige,
} from "@/components/experience/prestige-kit";

import { authenticatedRequest, getCurrentUser } from "@/lib/auth-client";

interface Membership {
  membershipType: "PRIMARY" | "SECONDARY";

  league: {
    id: string;
    name: string;
  };
}

interface RankingRow {
  position: number;
  rankChange?: number | null;
  userId: string;
  fullName: string;
  playerCode: string | null;
  inGameName: string | null;
  profileImageUrl: string | null;
  tournamentsPlayed: number;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  winRate: number;
  performancePoints: number;
  form: string;
  prestige?: CompactPrestige | null;
  entries?: Array<{ registrationId: string; tournamentId: string; tournamentName: string; entryName: string }>;
}

interface PersonalRankHistory {
  source: 'OBSERVED_DAILY_SNAPSHOTS';
  history: Array<{ day: string; capturedAt: string; position: number | null }>;
  note: string;
}

interface LeaderboardData {
  league: {
    id: string;
    name: string;
    code: string;
    logoUrl: string | null;
    region: string | null;
  };

  filter: {
    mode: "SOLO" | "DUO" | "TEAM" | null;
  };

  summary: {
    members: number;
    rankedPlayers: number;
    tournaments: number;
    verifiedMatches: number;
    lastUpdatedAt: string | null;
    comparisonCapturedAt?: string | null;
  };

  myPosition: number | null;
  rankings: RankingRow[];
}

function playerName(row: RankingRow) {
  return row.inGameName || row.fullName;
}

function EntryNames({ row }: { row: RankingRow }) {
  if (!row.entries?.length) return null;
  return <p className="theme-text-link mt-1 break-words text-xs" title={row.entries.map(entry => `${entry.entryName} · ${entry.tournamentName}`).join(', ')}>
    {Array.from(new Set(row.entries.map(entry => entry.entryName))).join(' · ')}
  </p>;
}

function formTone(outcome: string) {
  if (outcome === "W") {
    return "border-[var(--theme-border)] bg-[var(--theme-success-soft)] text-[var(--theme-success)]";
  }

  if (outcome === "D") {
    return "border-[var(--theme-border)] bg-[var(--theme-warning-soft)] text-[var(--theme-warning)]";
  }

  return "border-[var(--theme-border)] bg-[var(--theme-danger-soft)] text-[var(--theme-danger)]";
}

export default function LeaderboardsPage() {
  const [memberships, setMemberships] = useState<Membership[]>([]);

  const [selectedLeague, setSelectedLeague] = useState("");

  const [mode, setMode] = useState("");

  const [data, setData] = useState<LeaderboardData | null>(null);

  const [userId, setUserId] = useState("");
  const [rankHistory, setRankHistory] = useState<PersonalRankHistory | null>(null);
  const [historyError, setHistoryError] = useState("");

  const [loading, setLoading] = useState(true);

  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"POSITION" | "WIN_RATE" | "GD" | "GOALS">("POSITION");
  const [minMatches, setMinMatches] = useState<number>(0);
  const [rowLimit, setRowLimit] = useState<number>(25);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    void (async () => {
      try {
        const [current, leagues] = await Promise.all([
          getCurrentUser(),

          authenticatedRequest<{
            success: true;

            data: {
              leagues: Membership[];
            };

            error: null;
          }>("/leagues/my"),
        ]);

        const list = leagues.data.leagues;

        const requestedLeague = new URLSearchParams(window.location.search).get(
          "league",
        );

        const initialLeague =
          requestedLeague &&
          list.some((membership) => membership.league.id === requestedLeague)
            ? requestedLeague
            : (list.find(
                (membership) => membership.membershipType === "PRIMARY",
              )?.league.id ??
              list[0]?.league.id ??
              "");

        setUserId(current.id);

        setMemberships(list);

        setSelectedLeague(initialLeague);

        if (!initialLeague) {
          setLoading(false);
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Unable to load Leaderboards.",
        );

        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!selectedLeague) {
      return;
    }

    const suffix = mode ? "?mode=" + encodeURIComponent(mode) : "";
    const controller = new AbortController();
    let version = 0;
    let inFlight = false;
    let lastRequestedAt = 0;

    async function load(silent = false) {
      if (controller.signal.aborted) return;
      // Do not poll a hidden tab or an offline Android WebView. Window focus,
      // visibility and online events can fire together; one request is enough.
      if (silent && (
        document.visibilityState !== 'visible' ||
        navigator.onLine === false ||
        inFlight ||
        Date.now() - lastRequestedAt < 15_000
      )) return;
      const current = ++version;
      inFlight = true;
      lastRequestedAt = Date.now();
      if (!silent) { setLoading(true); setData(null); }
      try {
        const response = await authenticatedRequest<{ data: LeaderboardData }>(
          "/leagues/" + selectedLeague + "/rankings" + suffix, { signal: controller.signal },
        );
        if (controller.signal.aborted || current !== version) return;
        setData(response.data); setError('');
      } catch (err) {
        if (controller.signal.aborted || current !== version) return;
        setError(err instanceof Error ? err.message : 'Unable to load Leaderboard.');
      } finally {
        if (current === version) {
          inFlight = false;
          if (!controller.signal.aborted) setLoading(false);
        }
      }
    }
    void load();
    const update = () => { void load(true); };
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    window.addEventListener('online', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('online', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [selectedLeague, mode, refresh]);

  useEffect(() => {
    if (!selectedLeague || !userId) {
      setRankHistory(null);
      return;
    }
    const controller = new AbortController();
    setRankHistory(null);
    setHistoryError("");
    const suffix = mode ? "?mode=" + encodeURIComponent(mode) : "";
    void authenticatedRequest<{ success: true; data: PersonalRankHistory; error: null }>(
      "/leagues/" + selectedLeague + "/rankings/history" + suffix,
      { signal: controller.signal },
    ).then(result => {
      if (!controller.signal.aborted) setRankHistory(result.data);
    }).catch(err => {
      if (!controller.signal.aborted) setHistoryError(
        err instanceof Error ? err.message : "Ranking history is unavailable.",
      );
    });
    return () => controller.abort();
  }, [selectedLeague, mode, userId]);

  const allRankings = data?.rankings ?? [];
  const query = search.trim().toLocaleLowerCase();
  const filteredRankings = allRankings.filter((row) => {
    if (minMatches > 0 && row.matches < minMatches) return false;
    if (!query) return true;
    return [row.fullName, row.inGameName, row.playerCode,
      ...(row.entries ?? []).flatMap(entry => [entry.entryName, entry.tournamentName]),
    ].some(value => value?.toLocaleLowerCase().includes(query));
  });
  const rankings = [...filteredRankings].sort((a, b) => {
    if (sortBy === "WIN_RATE") return b.winRate - a.winRate || a.position - b.position;
    if (sortBy === "GD") return b.goalDifference - a.goalDifference || a.position - b.position;
    if (sortBy === "GOALS") return b.goalsFor - a.goalsFor || a.position - b.position;
    return a.position - b.position;
  });
  const visibleRankings = rankings.slice(0, rowLimit);
  const showPodium = !query && sortBy === "POSITION" && visibleRankings.length > 3;
  const podiumRows = showPodium ? visibleRankings.slice(0, 3) : [];
  const tableRows = showPodium ? visibleRankings.slice(3) : visibleRankings;

  const myPosition =
    data?.myPosition ??
    allRankings.find((row) => row.userId === userId)?.position ??
    null;

  function findMyRank() {
    setSearch('');
    setMinMatches(0);
    setSortBy("POSITION");
    setRowLimit(Math.max(allRankings.length, 25));
    window.requestAnimationFrame(() => {
      const target = Array.from(document.querySelectorAll(`[data-player-id="${userId}"]`))
        .find(element => (element as HTMLElement).offsetParent !== null);
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target?.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
    });
  }

  return (
    <SecondaryFeaturePage
      eyebrow="Competition"
      title="League Leaderboards"
      className="fc-leaderboard-page"
      subtitle="League-wide player performance combined automatically from verified FC ARENA Tournament results."
      backHref={selectedLeague ? "/leagues/" + selectedLeague : "/more"}
      backLabel={selectedLeague ? "League" : "More"}
      action={
        myPosition ? (
          <button
            type="button"
            className="theme-secondary-button min-h-11 rounded-lg px-4 py-2 focus-visible:outline-2 focus-visible:outline-offset-2"
            onClick={findMyRank}
          >Find my rank · #{myPosition}</button>
        ) : null
      }
    >
      {error ? <FcErrorState message={error} onRetry={() => setRefresh((value) => value + 1)} busy={loading} /> : null}

      {memberships.length === 0 && !loading ? (
        <FcEmptyState
          title="Join a League first"
          description="A League Leaderboard becomes available after you join an FC ARENA League."
          actionLabel="Open Leagues"
          actionHref="/leagues"
        />
      ) : (
        <>
          <FcFilterBar
            search={{
              value: search,
              onChange: (value) => { setSearch(value); setRowLimit(25); },
              placeholder: "Find player, team or Player ID",
              ariaLabel: "Find a player or team",
            }}
            selects={[
              {
                id: "leaderboard-league",
                label: "League",
                value: selectedLeague,
                onChange: (value) => { setSelectedLeague(value); setRowLimit(25); },
                options: memberships.map((membership) => ({
                  value: membership.league.id,
                  label: membership.league.name + (membership.membershipType === "PRIMARY" ? " · Primary" : ""),
                })),
              },
              {
                id: "leaderboard-mode",
                label: "Mode",
                value: mode,
                onChange: (value) => { setMode(value); setRowLimit(25); },
                options: [
                  { value: "", label: "All Tournaments" },
                  { value: "SOLO", label: "Solo" },
                  { value: "DUO", label: "Duo" },
                  { value: "TEAM", label: "Team" },
                ],
              },
            ]}
            sort={{
              label: "Sort by",
              value: sortBy,
              onChange: (value) => setSortBy(value as "POSITION" | "WIN_RATE" | "GD" | "GOALS"),
              options: [
                { value: "POSITION", label: "League Rank" },
                { value: "WIN_RATE", label: "Win Rate %" },
                { value: "GD", label: "Goal Difference" },
                { value: "GOALS", label: "Goals Scored" },
              ],
            }}
            chips={{
              ariaLabel: "Minimum matches played",
              value: String(minMatches),
              onChange: (value) => { setMinMatches(Number(value)); setRowLimit(25); },
              items: [
                { value: "0", label: "All players" },
                { value: "3", label: "3+ matches" },
                { value: "5", label: "5+ matches" },
                { value: "10", label: "10+ matches" },
              ],
            }}
            actions={
              <button
                type="button"
                disabled={loading}
                onClick={() => setRefresh((value) => value + 1)}
                className="theme-secondary-button min-h-10 rounded-xl border px-3.5 text-xs font-semibold disabled:opacity-50"
              >
                Refresh
              </button>
            }
            hasActiveFilters={Boolean(query) || Boolean(mode) || minMatches > 0 || sortBy !== "POSITION"}
            onReset={() => {
              setSearch("");
              setMode("");
              setMinMatches(0);
              setSortBy("POSITION");
              setRowLimit(25);
            }}
            resultSummary={data ? `${rankings.length} of ${allRankings.length} ranked players shown (Win +3 · Draw +1 · Loss +0)` : undefined}
          />

          {loading ? (
            <FcPanel className="p-8 text-center">
              <p className="theme-secondary-text text-sm">
                Calculating League performance...
              </p>
            </FcPanel>
          ) : data ? (
            <>
              <FcReveal className={styles.leagueHero} y={8}>
                <div className={styles.leagueHeroTop}>
                  <div className="flex min-w-0 items-center gap-3.5">
                    <FcCrest
                      name={data.league.name}
                      imageUrl={data.league.logoUrl}
                      size="lg"
                    />
                    <div className="min-w-0">
                      <p className={styles.leagueHeroCode}>
                        {data.league.code}
                      </p>
                      <h2 className={styles.leagueHeroName}>
                        {data.league.name}
                      </h2>
                      <p className={styles.leagueHeroMeta}>
                        {data.league.region || "FC ARENA League"}
                        {data.summary.lastUpdatedAt
                          ? ` · Updated ${new Date(data.summary.lastUpdatedAt).toLocaleString()}`
                          : " · Waiting for verified results"}
                      </p>
                    </div>
                  </div>
                </div>

                <div className={styles.heroStats}>
                  <div className={styles.heroStat}>
                    <p className={styles.heroStatLabel}>Ranked Players</p>
                    <p className={styles.heroStatValue}>{data.summary.rankedPlayers}</p>
                  </div>
                  <div className={styles.heroStat}>
                    <p className={styles.heroStatLabel}>Tournaments</p>
                    <p className={styles.heroStatValue}>{data.summary.tournaments}</p>
                  </div>
                  <div className={styles.heroStat}>
                    <p className={styles.heroStatLabel}>Verified Matches</p>
                    <p className={styles.heroStatValue}>{data.summary.verifiedMatches}</p>
                  </div>
                  <div className={styles.heroStat}>
                    <p className={styles.heroStatLabel}>Your Rank</p>
                    <p className={styles.heroStatValue} data-accent="gold">
                      {myPosition ? `#${myPosition}` : "—"}
                    </p>
                  </div>
                </div>
              </FcReveal>

              {rankings.length === 0 ? (
                <FcEmptyState
                  title={query ? "No matching players or teams" : "No ranking data yet"}
                  description={query ? "Try a team name, player name or FC ARENA Player ID." : "Once a Tournament match result is verified, player performance will be added to this League Leaderboard automatically."}
                />
              ) : (
                <>
                  {showPodium ? (
                    <section className={styles.podiumSection} aria-label="Top ranked players">
                      <div className={styles.podiumGrid}>
                        {podiumRows.map((row) => (
                          <FcPodiumItem key={`podium-${row.userId}`} rank={row.position}>
                            <article
                              data-player-id={row.userId}
                              data-rank={row.position}
                              className={styles.podiumCard}
                            >
                              <div className={styles.podiumTopRow}>
                                <span
                                  className={styles.podiumBadge}
                                  data-rank={row.position}
                                  aria-label={`Rank ${row.position}`}
                                >
                                  #{row.position}
                                </span>
                                <FcCrest
                                  name={playerName(row)}
                                  imageUrl={row.profileImageUrl}
                                  size={row.position === 1 ? "lg" : "md"}
                                />
                                <div className="min-w-0 flex-1 md:flex-none">
                                  <p className={styles.podiumEyebrow}>
                                    {row.position === 1
                                      ? "League leader"
                                      : row.position === 2
                                        ? "Runner-up"
                                        : "3rd place"}
                                  </p>
                                  <div className={`${styles.podiumName} inline-flex max-w-full flex-wrap items-center gap-1`}>
                                    <span>{playerName(row)}</span>
                                    {row.prestige?.badges?.length ? (
                                      <PrestigeCrestRow prestige={row.prestige} max={1} compact />
                                    ) : null}
                                  </div>
                                  <p className={styles.podiumSub}>
                                    {row.entries?.[0]?.entryName || `${row.matches} matches`} · {row.winRate}% win
                                  </p>
                                </div>
                                <div className={styles.podiumPoints}>
                                  <strong>{row.performancePoints}</strong>
                                  <span>pts</span>
                                </div>
                              </div>

                              <div className={styles.podiumFooter}>
                                <span>
                                  {row.wins}W–{row.draws}D–{row.losses}L · GD {row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference}
                                </span>
                                {row.form ? (
                                  <span className={styles.podiumMiniForm} aria-label={`Form ${row.form}`}>
                                    {row.form.slice(-5).split("").map((outcome, idx) => (
                                      <span
                                        key={`${row.userId}-${outcome}-${idx}`}
                                        className={`${styles.formChip} border ${formTone(outcome)}`}
                                      >
                                        {outcome}
                                      </span>
                                    ))}
                                  </span>
                                ) : null}
                              </div>
                            </article>
                          </FcPodiumItem>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  <ol className="fc-directory fc-directory-rankings md:hidden overflow-hidden rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)]" aria-label="League player rankings">
                    {tableRows.map((row) => (
                      <li key={row.userId} className={`${styles.mobileRowCard} ${row.userId === userId ? "theme-soft-accent" : ""}`}>
                        <div data-player-id={row.userId} className="fc-directory-row fc-directory-ranking">
                          <span
                            className={styles.rankPill}
                            data-rank={row.position}
                            aria-label={"Rank " + row.position}
                          >
                            #{row.position}
                            {row.rankChange != null && row.rankChange !== 0 ? (
                              <span
                                className={`${styles.rankMove} ${row.rankChange > 0 ? "text-[var(--theme-success)]" : "text-[var(--theme-danger)]"}`}
                                aria-label={`Rank change ${row.rankChange}`}
                              >
                                {row.rankChange > 0 ? `↑${row.rankChange}` : `↓${Math.abs(row.rankChange)}`}
                              </span>
                            ) : null}
                          </span>

                          <FcCrest
                            name={playerName(row)}
                            imageUrl={row.profileImageUrl}
                            size="sm"
                          />

                          <div className="fc-directory-identity">
                            <div className="theme-text inline-flex max-w-full flex-wrap items-center gap-1 font-semibold leading-tight">
                              <span className="min-w-0 break-words">{playerName(row)}</span>
                              {row.prestige?.badges?.length ? (
                                <PrestigeCrestRow prestige={row.prestige} max={1} compact />
                              ) : null}
                            </div>
                            <EntryNames row={row} />

                            <p className="theme-muted mt-0.5 text-[11px] tabular-nums">
                              {row.matches} MP · {row.tournamentsPlayed} T · GD {row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference}
                            </p>
                          </div>

                          <div className="fc-directory-points text-right">
                            <p className="theme-text text-sm font-extrabold tabular-nums">
                              {row.performancePoints} pts
                            </p>

                            <p className="theme-muted mt-0.5 text-[10px] font-semibold tabular-nums">
                              {row.winRate}% win
                            </p>
                          </div>
                        </div>

                         <details className="fc-row-details fc-directory-stats"><summary>Stats &amp; form</summary>
                         <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                          {[
                            ["W", row.wins],
                            ["D", row.draws],
                            ["L", row.losses],
                            ["GF", row.goalsFor],
                            ["GA", row.goalsAgainst],
                            [
                              "GD",
                              row.goalDifference > 0
                                ? "+" + row.goalDifference
                                : row.goalDifference,
                            ],
                          ].map(([label, value]) => (
                            <div
                              key={label}
                              className="theme-soft-accent rounded-lg border px-2 py-2"
                            >
                              <p className="theme-muted text-[10px] font-semibold uppercase tracking-[0.08em]">{label}</p>

                              <p className="theme-text mt-1 text-xs font-bold tabular-nums">
                                {value}
                              </p>
                            </div>
                          ))}
                        </div>

                        {row.form ? (
                          <div className="mt-3 flex items-center gap-1.5">
                            <span className="theme-muted mr-1 text-xs uppercase tracking-[0.12em]">
                              Form
                            </span>

                            {row.form.split("").map((outcome, index) => (
                              <span
                                key={outcome + index}
                                className={
                                  "grid h-6 w-6 place-items-center rounded-md border text-xs font-bold " +
                                  formTone(outcome)
                                }
                              >
                                {outcome}
                              </span>
                            ))}
                          </div>
                         ) : null}
                         </details>
                      </li>
                    ))}
                  </ol>

                  <FcPanel className="hidden overflow-hidden md:block">
                    <div className="fc-scroll-region overflow-x-auto" tabIndex={0} role="region" aria-label="League leaderboard table">
                      <table className="fc-ranked-table w-full min-w-[900px] text-sm">
                        <thead className="theme-soft-accent text-left">
                          <tr className="theme-muted text-[11px] uppercase tracking-wider">
                            <th className="px-4 py-3">Rank</th>

                            <th className="px-4 py-3">Player</th>

                            <th className="px-3 py-3 text-center">T</th>

                            <th className="px-3 py-3 text-center">MP</th>

                            <th className="px-3 py-3 text-center">W</th>

                            <th className="px-3 py-3 text-center">D</th>

                            <th className="px-3 py-3 text-center">L</th>

                            <th className="px-3 py-3 text-center">GF</th>

                            <th className="px-3 py-3 text-center">GA</th>

                            <th className="px-3 py-3 text-center">GD</th>

                            <th className="px-3 py-3 text-center">Win %</th>

                            <th className="px-4 py-3 text-center">Form</th>

                            <th className="px-4 py-3 text-right">
                              Points
                            </th>
                          </tr>
                        </thead>

                        <tbody>
                          {tableRows.map((row) => (
                            <tr
                              data-player-id={row.userId}
                              key={row.userId}
                              className={
                                "border-t theme-divider transition-colors hover:bg-[var(--theme-secondary-background)]/60 " +
                                (row.userId === userId
                                  ? "theme-soft-accent"
                                  : "")
                              }
                            >
                              <td className="theme-text px-4 py-3 font-bold tabular-nums">
                                <span className={styles.rankPill} data-rank={row.position}>
                                  #{row.position}
                                  {row.rankChange != null && row.rankChange !== 0 ? (
                                    <span
                                      className={`${styles.rankMove} ${row.rankChange > 0 ? "text-[var(--theme-success)]" : "text-[var(--theme-danger)]"}`}
                                      aria-label={`Rank change ${row.rankChange}`}
                                    >
                                      {row.rankChange > 0 ? `↑${row.rankChange}` : `↓${Math.abs(row.rankChange)}`}
                                    </span>
                                  ) : null}
                                </span>
                              </td>

                              <td className="px-4 py-3">
                                <div className="flex items-center gap-3">
                                  <FcCrest
                                    name={playerName(row)}
                                    imageUrl={row.profileImageUrl}
                                    size="sm"
                                  />

                                  <div className="min-w-0">
                                    <div className="theme-text flex min-w-0 items-center gap-1.5 font-semibold">
                                      <span className="truncate">{playerName(row)}</span>
                                      {row.prestige?.badges?.length ? (
                                        <PrestigeCrestRow prestige={row.prestige} max={1} compact />
                                      ) : null}
                                    </div>

                                    <p className="theme-muted mt-0.5 text-xs">
                                      {row.playerCode || row.fullName}
                                    </p>
                                    <EntryNames row={row} />
                                  </div>
                                </div>
                              </td>

                              <td className="px-3 py-3 text-center tabular-nums">
                                {row.tournamentsPlayed}
                              </td>

                              <td className="px-3 py-3 text-center tabular-nums">
                                {row.matches}
                              </td>

                              <td className="px-3 py-3 text-center tabular-nums">
                                {row.wins}
                              </td>

                              <td className="px-3 py-3 text-center tabular-nums">
                                {row.draws}
                              </td>

                              <td className="px-3 py-3 text-center tabular-nums">
                                {row.losses}
                              </td>

                              <td className="px-3 py-3 text-center tabular-nums">
                                {row.goalsFor}
                              </td>

                              <td className="px-3 py-3 text-center tabular-nums">
                                {row.goalsAgainst}
                              </td>

                              <td className="px-3 py-3 text-center font-semibold tabular-nums">
                                {row.goalDifference > 0
                                  ? "+" + row.goalDifference
                                  : row.goalDifference}
                              </td>

                              <td className="px-3 py-3 text-center tabular-nums">
                                {row.winRate}%
                              </td>

                              <td className="px-4 py-3 text-center">
                                {row.form ? (
                                  <span className={styles.podiumMiniForm}>
                                    {row.form.slice(-5).split("").map((outcome, idx) => (
                                      <span
                                        key={`${row.userId}-d-${outcome}-${idx}`}
                                        className={`${styles.formChip} border ${formTone(outcome)}`}
                                      >
                                        {outcome}
                                      </span>
                                    ))}
                                  </span>
                                ) : (
                                  <span className="theme-muted text-xs">—</span>
                                )}
                              </td>

                              <td className="theme-text-link px-4 py-3 text-right text-base font-extrabold tabular-nums">
                                {row.performancePoints} pts
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </FcPanel>
                  <FcShowMoreBar
                    shownCount={visibleRankings.length}
                    totalCount={rankings.length}
                    step={25}
                    noun="ranked players"
                    onShowMore={() => setRowLimit((prev) => prev + 25)}
                    onShowAll={() => setRowLimit(rankings.length)}
                  />
                </>
              )}

              <p className="theme-muted text-xs">{data.summary.comparisonCapturedAt ? `Rank movement since saved snapshot: ${new Date(data.summary.comparisonCapturedAt).toLocaleString()}` : "Rank history starts with today’s saved table. Movement appears after a later day’s visit."}</p>

              <details aria-labelledby="my-ranking-history-title" className="fc-rank-history rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] px-4 sm:px-5">
                <summary className="min-h-11 cursor-pointer py-3"><h2 id="my-ranking-history-title" className={`theme-text ${styles.rankHistoryTitle}`}>My rank history</h2></summary>
                <div className="pb-4">
                <p className="theme-secondary-text mt-1 text-xs leading-5">
                  Most recent 14 saved daily snapshots (from up to 90 days of history) in this competition mode.
                  Missing dates and unranked days are never estimated.
                </p>
                {historyError ? (
                  <p role="status" className="theme-secondary-text mt-3 text-sm">History temporarily unavailable. Current rankings still work.</p>
                ) : rankHistory?.history.length ? (
                  <ol className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                    {rankHistory.history.slice(-14).map(point => (
                      <li key={point.day} className="theme-soft-accent rounded-xl border px-3 py-3 text-center">
                        <span className="theme-secondary-text block text-xs">{new Date(point.day + 'T12:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}</span>
                        <span className="theme-text mt-1 block text-lg font-bold">{point.position === null ? '—' : `#${point.position}`}</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p role="status" className="theme-secondary-text mt-3 text-sm">
                    {rankHistory ? 'No historical daily snapshots recorded yet.' : 'Loading previous ranks…'}
                  </p>
                )}
                </div>
              </details>

              <details className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4">
                <summary className="theme-text cursor-pointer text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2">
                  How FC ARENA League rankings work
                </summary>
                <p className="theme-secondary-text mt-3 text-sm leading-6">
                  Only confirmed Tournament results count. Performance Points = 3 for a win + 1 for a draw.
                  Ties are sorted by wins, win rate, goal difference, goals scored, then player name and ID.
                  Daily ranking movement compares your position with the previous recorded league snapshot;
                  a new league or mode may not yet have previous history.
                </p>
              </details>
            </>
          ) : null}
        </>
      )}
    </SecondaryFeaturePage>
  );
}
