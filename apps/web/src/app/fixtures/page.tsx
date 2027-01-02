"use client";
import { useActiveLeague } from '@/lib/active-league';
import { registerAppRefresh } from '@/lib/app-refresh';

import { hydrateFixtureFeed, loadFixtureFeed } from '@/lib/fixture-feed';
import { readFixturesViewState, saveFixturesViewState } from '@/lib/fixture-view-state';
import { formatFixtureDateLong, formatMatchdayDateRange } from '@/lib/matchday-dates';
import { ApiError } from "@/lib/api";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { AppShell } from "@/components/app/app-shell";
import { PremiumHero } from "@/components/fc/premium-ui";

import { InlineResultPanel } from "@/components/fixtures/inline-result-panel";
import { FixtureTeamButton } from '@/components/tournaments/fixture-team-button';

import { FcFilterBar } from "@/components/fc/fc-filter-bar";
import {
  FcErrorState,
  FcEmptyState,
  FcLoadingScreen,
  FcSectionHeading,
  FcStatusBadge,
  legFormatLabel,
} from "@/components/fc/fc-ui";

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from "@/lib/auth-client";

interface Membership {
  membershipType: "PRIMARY" | "SECONDARY";

  adminRole: "OWNER" | "ADMIN" | null;

  league: {
    id: string;
    name: string;
  };
}

interface Tournament {
  id: string;
  name: string;
  status?: string;
}

interface Entry {
  id: string;
  entryName: string | null;
  entryLogoUrl?: string | null;

  members: Array<{
    id: string;
    fullName: string;
    inGameName: string | null;
    playerCode?: string | null;
  }>;
}

interface Fixture {
  id: string;
  fixtureCode: string;
  matchday: number | null;
  roundNumber: number;
  roundName: string;
  status: string;
  scheduledAt: string | null;
  venue?: string | null;
  phase?: string;
  competitionFormat?: string;
  legType?: string;

  group?: {
    id: string;
    name: string;
  } | null;

  home: Entry | null;
  away: Entry | null;

  match: {
    id: string;
    matchCode: string | null;
    status: string;
    completedGames?: number | null;
    expectedGames?: number | null;
    pendingVerification?: boolean;
    officialScore?: {
      homeScore: number;
      awayScore: number;
    } | null;
    confirmedResult?: {
      homeScore: number;
      awayScore: number;
      status: string;
    } | null;
  } | null;
}

interface FixtureItem extends Fixture {
  tournamentId: string;
  tournamentName: string;
  leagueId: string;
  leagueName: string;
}

type Filter = "ALL" | "UPCOMING" | "LIVE" | "COMPLETED";

function entryName(entry: Entry | null) {
  if (!entry) {
    return "TBD";
  }

  return (
    entry.entryName ||
    entry.members[0]?.inGameName ||
    entry.members[0]?.fullName ||
    "Entry"
  );
}

const COMPLETED_FIXTURE_STATUSES = new Set(["COMPLETED", "VERIFIED", "FORFEIT"]);
const LIVE_FIXTURE_STATUSES = new Set(["LIVE", "IN_PROGRESS"]);

function isCancelledFixture(fixture: FixtureItem): boolean {
  return (
    fixture.match?.status?.toUpperCase() === "CANCELLED" ||
    fixture.status?.toUpperCase() === "CANCELLED"
  );
}

function fixtureFilter(fixture: FixtureItem): Exclude<Filter, "ALL"> {
  const matchStatus = fixture.match?.status?.toUpperCase();
  const fixStatus = fixture.status?.toUpperCase();

  if (
    (matchStatus && COMPLETED_FIXTURE_STATUSES.has(matchStatus)) ||
    (fixStatus && COMPLETED_FIXTURE_STATUSES.has(fixStatus)) ||
    isCancelledFixture(fixture)
  ) {
    return "COMPLETED";
  }

  if (
    (matchStatus && LIVE_FIXTURE_STATUSES.has(matchStatus)) ||
    (fixStatus && LIVE_FIXTURE_STATUSES.has(fixStatus))
  ) {
    return "LIVE";
  }

  return "UPCOMING";
}

function liveProgressLabel(match: Fixture["match"]): string | null {
  if (!match) return null;
  if (match.pendingVerification) return "Pending verify";
  if (
    typeof match.completedGames === "number" &&
    typeof match.expectedGames === "number" &&
    match.expectedGames > 0
  ) {
    return match.completedGames >= match.expectedGames
      ? `${match.completedGames}/${match.expectedGames} · Submit`
      : `${match.completedGames}/${match.expectedGames} played`;
  }
  return null;
}

function compareScheduled(first: FixtureItem, second: FixtureItem, descending: boolean): number {
  const firstMs = first.scheduledAt ? new Date(first.scheduledAt).getTime() : NaN;
  const secondMs = second.scheduledAt ? new Date(second.scheduledAt).getTime() : NaN;
  const firstValid = !Number.isNaN(firstMs);
  const secondValid = !Number.isNaN(secondMs);
  if (!firstValid && !secondValid) {
    return descending ? second.roundNumber - first.roundNumber : first.roundNumber - second.roundNumber;
  }
  if (!firstValid) return 1;
  if (!secondValid) return -1;
  if (firstMs !== secondMs) return descending ? secondMs - firstMs : firstMs - secondMs;
  return descending ? second.roundNumber - first.roundNumber : first.roundNumber - second.roundNumber;
}

function dateGroup(value: string | null) {
  if (!value) {
    return "Unscheduled";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Unscheduled";
  }

  const today = new Date();

  const startToday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
  );

  const startTarget = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );

  const diff = Math.round(
    (startTarget.getTime() - startToday.getTime()) / 86_400_000,
  );

  if (diff === 0) {
    return "Today";
  }

  if (diff === 1) {
    return "Tomorrow";
  }

  if (diff >= 2 && diff <= 7) {
    return "This Week";
  }

  if (diff > 7) {
    return "Later";
  }

  return "Earlier";
}

function fixtureStage(fixture: FixtureItem) {
  if (fixture.phase === "PLAYOFF") return "KNOCKOUT";
  if (fixture.group) {
    return "GROUP_STAGE";
  }

  const name = fixture.roundName.toUpperCase();

  if (
    name.includes("ROUND OF") ||
    name.includes("QUARTER") ||
    name.includes("SEMI") ||
    name.includes("FINAL")
  ) {
    return "KNOCKOUT";
  }

  return "LEAGUE";
}

function statusTone(fixture: FixtureItem) {
  if (isCancelledFixture(fixture)) {
    return "slate" as const;
  }

  const category = fixtureFilter(fixture);

  if (category === "COMPLETED") {
    return "emerald" as const;
  }

  if (category === "LIVE") {
    return "red" as const;
  }

  if (fixture.status === "POSTPONED") {
    return "amber" as const;
  }

  return "cyan" as const;
}

export default function FixturesPage() {
  const router = useRouter();

  const [user, setUser] = useState<CurrentUser | null>(null);

  const [memberships, setMemberships] = useState<Membership[]>([]);

  const [selectedLeagueId, setSelectedLeagueId] = useActiveLeague(user?.id, memberships);

  const [tournaments, setTournaments] = useState<Tournament[]>([]);

  const [selectedTournamentId, setSelectedTournamentId] = useState("ALL");

  const [fixtures, setFixtures] = useState<FixtureItem[]>([]);

  const [scope, setScope] = useState<"MY" | "ALL">("MY");
  const [retry, setRetry] = useState(0);

  const [filter, setFilter] = useState<Filter>("ALL");

  const [selectedGroupId, setSelectedGroupId] = useState("ALL");

  const [selectedMatchday, setSelectedMatchday] = useState("ALL");

  const [selectedStage, setSelectedStage] = useState("ALL");

  const [selectedTeam, setSelectedTeam] = useState("ALL");

  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<"earliest" | "latest">("earliest");

  const [expandedResultMatchId, setExpandedResultMatchId] = useState<
    string | null
  >(null);

  const [loading, setLoading] = useState(true);

  const [error, setError] = useState("");
  const feedState = useRef<{ leagueId: string; version?: string }>({ leagueId: '' });
  const refreshFeed = useRef<((force?: boolean) => Promise<boolean>) | null>(null);
  const hydratedUserIdRef = useRef<string | null>(null);
  const restoredLimitRef = useRef(40);
  const pendingScrollYRef = useRef(0);
  const hasLoadedFeedRef = useRef(false);
  const [renderPage, setRenderPage] = useState({ key: '', limit: 40 });

  useEffect(() => {
    let active = true, loaded = false;
    const controller = new AbortController();
    async function load() {
      try {
        const [current, leagues] = await Promise.all([
          getCurrentUser({ signal: controller.signal }),
          authenticatedRequest<{ data: { leagues: Membership[] } }>('/leagues/my', { signal: controller.signal }),
        ]);
        if (!active) return;
        if (hydratedUserIdRef.current !== current.id) {
          hydratedUserIdRef.current = current.id;
          const saved = readFixturesViewState(current.id);
          setScope(saved.scope);
          setFilter(saved.filter);
          setSelectedTournamentId(saved.selectedTournamentId);
          setSelectedGroupId(saved.selectedGroupId);
          setSelectedMatchday(saved.selectedMatchday);
          setSelectedStage(saved.selectedStage);
          setSelectedTeam(saved.selectedTeam);
          setSearchQuery(saved.searchQuery);
          setSortOrder(saved.sortOrder);
          setExpandedResultMatchId(saved.expandedResultMatchId);
          restoredLimitRef.current = saved.renderLimit;
          pendingScrollYRef.current = saved.scrollY;
        }
        setUser(current); setMemberships(leagues.data.leagues);
        loaded = true;
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) router.replace('/login');
        else setError(err instanceof ApiError ? err.message : 'Unable to load fixtures. Please retry.');
      } finally { if (active) setLoading(false); }
    }
    void load();
    const recover = () => { if (!loaded) setRetry(value => value + 1); };
    window.addEventListener('online', recover);
    return () => { active = false; controller.abort(); window.removeEventListener('online', recover); };
  }, [router, retry]);

  useEffect(() => {
    if (!selectedLeagueId) return;
    let active = true, epoch = 0;
    let requestController: AbortController | null = null;
    let pending: Promise<boolean> | null = null;
    const switchedLeague = Boolean(feedState.current.leagueId) && feedState.current.leagueId !== selectedLeagueId;
    if (feedState.current.leagueId !== selectedLeagueId) {
      feedState.current = { leagueId: selectedLeagueId };
      hasLoadedFeedRef.current = false;
      setFixtures([]); setTournaments([]); setLoading(true); setError('');
      if (switchedLeague) {
        setSelectedTournamentId('ALL'); setSelectedGroupId('ALL'); setSelectedMatchday('ALL');
        setSelectedStage('ALL'); setSelectedTeam('ALL'); setExpandedResultMatchId(null);
      }
    }
    const load = (force = false): Promise<boolean> => {
      if (!active || navigator.onLine === false || (!force && document.visibilityState === 'hidden')) return Promise.resolve(false);
      if (pending && !force) return pending;
      requestController?.abort(); requestController = new AbortController();
      const generation = ++epoch;
      const signal = requestController.signal;
      const current = (async () => {
        try {
          const feed = await loadFixtureFeed(selectedLeagueId, force ? undefined : feedState.current.version, signal);
          if (!active || generation !== epoch) return false;
          if (!feed.unchanged) {
            feedState.current = { leagueId: selectedLeagueId, version: feed.version };
            setTournaments(feed.tournaments); setFixtures(hydrateFixtureFeed(feed));
            setSelectedTournamentId((current) =>
              current !== 'ALL' && !feed.tournaments.some((item) => item.id === current) ? 'ALL' : current
            );
          }
          hasLoadedFeedRef.current = true;
          setError('');
          return true;
        } catch (err) {
          if (!active || signal.aborted || generation !== epoch) return false;
          if (err instanceof ApiError && err.status === 401) router.replace('/login');
          else setError(err instanceof ApiError ? err.message : 'Unable to refresh fixtures. Your loaded schedule is still available.');
          return false;
        } finally {
          if (active && generation === epoch) { setLoading(false); pending = null; }
        }
      })();
      pending = current;
      return current;
    };
    refreshFeed.current = load;
    const unsubscribeRefresh = registerAppRefresh(() => load(true));
    void load();
    const refresh = () => { void load(); };
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener('focus', refresh); window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false; epoch++; requestController?.abort(); window.clearInterval(timer); unsubscribeRefresh();
      if (refreshFeed.current === load) refreshFeed.current = null;
      window.removeEventListener('focus', refresh); window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [selectedLeagueId, retry, router]);

  const selectedMembership = useMemo(
    () =>
      memberships.find((item) => item.league.id === selectedLeagueId) ?? null,
    [memberships, selectedLeagueId],
  );

  const visibleFixtures = useMemo(() => {
    let values = scope === "MY" ? fixtures.filter(fixture => [fixture.home, fixture.away].some(entry => entry?.members.some(member => member.id === user?.id))) : fixtures;

    if (selectedTournamentId !== "ALL") {
      values = values.filter(
        (fixture) => fixture.tournamentId === selectedTournamentId,
      );
    }

    if (filter !== "ALL") {
      values = values.filter((fixture) => fixtureFilter(fixture) === filter);
    }

    if (selectedGroupId !== "ALL") {
      values = values.filter(
        (fixture) => fixture.group?.id === selectedGroupId,
      );
    }

    if (selectedMatchday !== "ALL") {
      values = values.filter(
        (fixture) =>
          String(fixture.matchday ?? fixture.roundNumber) === selectedMatchday,
      );
    }

    if (selectedStage !== "ALL") {
      values = values.filter(
        (fixture) => fixtureStage(fixture) === selectedStage,
      );
    }

    if (selectedTeam !== "ALL") {
      const normalizedTeam = selectedTeam.trim().toLocaleLowerCase();

      values = values.filter((fixture) => {
        const home = entryName(fixture.home).trim().toLocaleLowerCase();

        const away = entryName(fixture.away).trim().toLocaleLowerCase();

        return home === normalizedTeam || away === normalizedTeam;
      });
    }

    const q = searchQuery.trim().toLocaleLowerCase();
    if (q) {
      values = values.filter((fixture) =>
        [
          fixture.fixtureCode,
          fixture.tournamentName,
          fixture.roundName,
          entryName(fixture.home),
          entryName(fixture.away),
        ].some((text) => text?.toLocaleLowerCase().includes(q)),
      );
    }

    const rank = { LIVE: 0, UPCOMING: 1, COMPLETED: 2 } as const;
    return [...values].sort((first, second) => {
      if (sortOrder === "latest") {
        return compareScheduled(first, second, true);
      }

      const firstBucket = fixtureFilter(first);
      const secondBucket = fixtureFilter(second);
      if (rank[firstBucket] !== rank[secondBucket]) {
        return rank[firstBucket] - rank[secondBucket];
      }

      return compareScheduled(first, second, firstBucket === "COMPLETED");
    });
  }, [
    scope, user,
    fixtures,
    selectedTournamentId,
    filter,
    selectedGroupId,
    selectedMatchday,
    selectedStage,
    selectedTeam,
    searchQuery,
    sortOrder,
  ]);

  const availableGroups = useMemo(() => {
    const map = new Map<string, string>();

    for (const fixture of fixtures) {
      if (
        selectedTournamentId !== "ALL" &&
        fixture.tournamentId !== selectedTournamentId
      ) {
        continue;
      }

      if (fixture.group) {
        map.set(fixture.group.id, fixture.group.name);
      }
    }

    return Array.from(map.entries());
  }, [fixtures, selectedTournamentId]);

  const availableMatchdays = useMemo(
    () =>
      Array.from(
        new Set(
          fixtures
            .filter(
              (fixture) =>
                selectedTournamentId === "ALL" ||
                fixture.tournamentId === selectedTournamentId,
            )
            .map((fixture) => fixture.matchday ?? fixture.roundNumber)
            .filter((value): value is number => typeof value === "number"),
        ),
      ).sort((a, b) => a - b),
    [fixtures, selectedTournamentId],
  );

  const matchdayOptionDates = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const fixture of fixtures) {
      if (selectedTournamentId !== "ALL" && fixture.tournamentId !== selectedTournamentId) continue;
      const md = fixture.matchday ?? fixture.roundNumber;
      if (typeof md !== "number" || !fixture.scheduledAt) continue;
      if (!map.has(md)) map.set(md, []);
      map.get(md)!.push(fixture.scheduledAt);
    }
    return map;
  }, [fixtures, selectedTournamentId]);

  const availableTeams = useMemo(() => {
    const map = new Map<string, string>();

    for (const fixture of fixtures) {
      if (
        selectedTournamentId !== "ALL" &&
        fixture.tournamentId !== selectedTournamentId
      ) {
        continue;
      }

      if (
        selectedGroupId !== "ALL" &&
        fixture.group?.id !== selectedGroupId
      ) {
        continue;
      }

      for (const entry of [fixture.home, fixture.away]) {
        if (!entry) {
          continue;
        }

        const name = entryName(entry).trim();

        if (!name || name === "TBD") {
          continue;
        }

        map.set(name.toLocaleLowerCase(), name);
      }
    }

    return Array.from(map.values()).sort((first, second) =>
      first.localeCompare(second),
    );
  }, [fixtures, selectedTournamentId, selectedGroupId]);

  async function refreshTournamentFixtures() {
    await refreshFeed.current?.(true);
  }

  const filterKey = [selectedLeagueId, scope, selectedTournamentId, filter, selectedGroupId, selectedMatchday, selectedStage, selectedTeam, searchQuery, sortOrder].join('\0');
  const renderLimit = renderPage.key === filterKey ? renderPage.limit : 40;

  useEffect(() => {
    if (!selectedLeagueId || !user?.id || hydratedUserIdRef.current !== user.id) return;
    if (restoredLimitRef.current > 40) {
      const targetLimit = restoredLimitRef.current;
      restoredLimitRef.current = 40;
      setRenderPage({ key: filterKey, limit: targetLimit });
    }
  }, [selectedLeagueId, user?.id, filterKey]);

  const latestViewStateRef = useRef({
    userId: undefined as string | undefined,
    scope,
    filter,
    selectedTournamentId,
    selectedGroupId,
    selectedMatchday,
    selectedStage,
    selectedTeam,
    searchQuery,
    sortOrder,
    renderLimit,
    expandedResultMatchId,
  });

  latestViewStateRef.current = {
    userId: user?.id,
    scope,
    filter,
    selectedTournamentId,
    selectedGroupId,
    selectedMatchday,
    selectedStage,
    selectedTeam,
    searchQuery,
    sortOrder,
    renderLimit,
    expandedResultMatchId,
  };

  const persistCurrentViewState = (explicitScrollY?: number) => {
    const current = latestViewStateRef.current;
    if (!current.userId || hydratedUserIdRef.current !== current.userId) return;
    const rawScrollY =
      typeof explicitScrollY === 'number' && Number.isFinite(explicitScrollY)
        ? explicitScrollY
        : typeof window !== 'undefined'
          ? window.scrollY
          : 0;
    const scrollY =
      pendingScrollYRef.current > 0 ? pendingScrollYRef.current : Math.max(0, Math.round(rawScrollY));
    saveFixturesViewState(current.userId, {
      scope: current.scope,
      filter: current.filter,
      selectedTournamentId: current.selectedTournamentId,
      selectedGroupId: current.selectedGroupId,
      selectedMatchday: current.selectedMatchday,
      selectedStage: current.selectedStage,
      selectedTeam: current.selectedTeam,
      searchQuery: current.searchQuery,
      sortOrder: current.sortOrder,
      renderLimit: current.renderLimit,
      expandedResultMatchId: current.expandedResultMatchId,
      scrollY,
    });
  };

  useEffect(() => {
    if (!user?.id || hydratedUserIdRef.current !== user.id) return;
    saveFixturesViewState(user.id, {
      scope,
      filter,
      selectedTournamentId,
      selectedGroupId,
      selectedMatchday,
      selectedStage,
      selectedTeam,
      searchQuery,
      sortOrder,
      renderLimit,
      expandedResultMatchId,
      scrollY:
        pendingScrollYRef.current > 0
          ? pendingScrollYRef.current
          : Math.max(0, Math.round(typeof window !== 'undefined' ? window.scrollY : 0)),
    });
  }, [
    user?.id,
    scope,
    filter,
    selectedTournamentId,
    selectedGroupId,
    selectedMatchday,
    selectedStage,
    selectedTeam,
    searchQuery,
    sortOrder,
    renderLimit,
    expandedResultMatchId,
  ]);

  useEffect(() => {
    if (!user?.id || hydratedUserIdRef.current !== user.id || !hasLoadedFeedRef.current || loading) return;
    const targetScrollY = pendingScrollYRef.current;
    if (targetScrollY <= 0) return;
    pendingScrollYRef.current = 0;
    const frameId = window.requestAnimationFrame(() => {
      window.scrollTo({ top: targetScrollY, behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [user?.id, loading, fixtures.length]);

  useEffect(() => {
    const handlePageHide = () => {
      persistCurrentViewState(window.scrollY);
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      persistCurrentViewState(window.scrollY);
    };
  }, []);
  const displayedFixtures = useMemo(() => visibleFixtures.slice(0, renderLimit), [visibleFixtures, renderLimit]);

  const grouped = useMemo(() => {
    const groups = new Map<string, FixtureItem[]>();

    for (const fixture of displayedFixtures) {
      const key = fixtureFilter(fixture) === "COMPLETED" ? "Completed" : dateGroup(fixture.scheduledAt);

      const list = groups.get(key) ?? [];

      list.push(fixture);

      groups.set(key, list);
    }

    const completedItems = groups.get("Completed");
    if (completedItems) {
      completedItems.sort((first, second) => compareScheduled(first, second, true));
    }

    const order = [
      "Today",
      "Tomorrow",
      "This Week",
      "Later",
      "Unscheduled",
      "Earlier",
      "Completed",
    ];

    return order
      .filter((key) => groups.has(key))
      .map((key) => [key, groups.get(key) ?? []] as const);
  }, [displayedFixtures]);

  const upcomingCount = fixtures.filter(
    (fixture) => fixtureFilter(fixture) === "UPCOMING",
  ).length;

  const liveCount = fixtures.filter(
    (fixture) => fixtureFilter(fixture) === "LIVE",
  ).length;

  const completedCount = fixtures.filter(
    (fixture) => fixtureFilter(fixture) === "COMPLETED" && !isCancelledFixture(fixture),
  ).length;

  const todayCount = fixtures.filter((fixture) => {
    const bucket = fixtureFilter(fixture);
    return (bucket === "UPCOMING" || bucket === "LIVE") && dateGroup(fixture.scheduledAt) === "Today";
  }).length;

  if (!user && error) return <AppShell><FcErrorState message={error} onRetry={() => { setError(""); setRetry(value => value + 1); }} /></AppShell>;

  if (!user || (loading && memberships.length === 0)) {
    return <AppShell currentUser={user ?? undefined}><FcLoadingScreen label="Loading Fixtures..." embedded /></AppShell>;
  }

  return (
    <AppShell currentUser={user} playerName={user.player?.identity?.inGameName}>
      <div className="premium-page premium-fixture-page">
        <PremiumHero
          variant="editorial"
          eyebrow="The matchday centre"
          title="Fixtures"
          description="Every opponent. Every matchday. Every result."
          action={
            selectedMembership?.adminRole ? (
              <div className="flex gap-2">
                <Link
                  href="/fixtures/manage"
                  className="theme-secondary-button premium-button"
                >
                  Manage
                </Link>

                <Link
                  href="/fixtures/generate"
                  className="theme-primary-button premium-button"
                >
                  + Create Fixtures
                </Link>
              </div>
            ) : null
          }
        />

        {error ? <FcErrorState message={error} onRetry={() => { setError(""); setRetry(value => value + 1); }} /> : null}

        {memberships.length === 0 ? (
          <FcEmptyState
            title="No League fixtures yet"
            description="Join or create a League first. Tournament fixtures from that League will automatically appear here."
            actionLabel="Open Leagues"
            actionHref="/leagues"
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-1 gap-2" role="group" aria-label="Match scope">
                {(["MY", "ALL"] as const).map((value) => (
                  <button
                    key={value}
                    aria-pressed={scope === value}
                    onClick={() => setScope(value)}
                    className={`${scope === value ? "theme-primary-button" : "theme-secondary-button"} min-h-10 flex-1 rounded-xl px-3.5 py-2 text-xs font-semibold sm:text-sm`}
                  >
                    {value === "MY" ? "My Matches" : "All Matches"}
                  </button>
                ))}
              </div>
              <section className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Matchday summary">
                <span className="theme-soft-accent rounded-full border px-2.5 py-1 font-semibold tabular-nums">{upcomingCount} Upcoming</span>
                <span className="theme-soft-accent rounded-full border px-2.5 py-1 font-semibold tabular-nums">{todayCount} Today</span>
                {liveCount > 0 ? <span className="theme-tone-danger rounded-full border px-2.5 py-1 font-semibold tabular-nums">{liveCount} Live</span> : null}
                <span className="theme-soft-accent rounded-full border px-2.5 py-1 font-semibold tabular-nums">{completedCount} Completed</span>
              </section>
            </div>

            <div
              className="fc-fixture-filters grid gap-2"
              role="group"
              aria-label="Filter matches by status"
            >
              {(["ALL", "UPCOMING", "LIVE", "COMPLETED"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                  className="fc-fixture-filter min-h-11 rounded-xl border px-3 py-2 text-xs font-semibold whitespace-nowrap"
                >
                  {value}
                </button>
              ))}
            </div>

            <FcFilterBar
              search={{
                value: searchQuery,
                onChange: setSearchQuery,
                placeholder: "Search player, team, code or round...",
                ariaLabel: "Search fixtures",
              }}
              sort={{
                label: "Schedule order",
                value: sortOrder,
                onChange: (value) => setSortOrder(value === "latest" ? "latest" : "earliest"),
                options: [
                  { value: "earliest", label: "Earliest first" },
                  { value: "latest", label: "Latest first" },
                ],
              }}
              hasActiveFilters={
                Boolean(searchQuery.trim()) ||
                filter !== "ALL" ||
                selectedTournamentId !== "ALL" ||
                selectedGroupId !== "ALL" ||
                selectedMatchday !== "ALL" ||
                selectedStage !== "ALL" ||
                selectedTeam !== "ALL"
              }
              onReset={() => {
                setSearchQuery("");
                setSelectedGroupId("ALL");
                setSelectedMatchday("ALL");
                setSelectedStage("ALL");
                setSelectedTeam("ALL");
                setFilter("ALL");
                setSelectedTournamentId("ALL");
              }}
              resultSummary={`${visibleFixtures.length} matching fixtures`}
            />

            <details className="premium-filter-workbench theme-panel rounded-2xl border px-3.5 py-1">
              <summary className="theme-text flex min-h-11 items-center justify-between gap-2 text-sm">
                <span>League, tournament &amp; stage filters</span>
                <span className="theme-secondary-text text-xs font-medium">
                  {selectedMembership?.league.name ?? "All"}
                </span>
              </summary>
              <div className="grid gap-2.5 pb-3 pt-1 sm:grid-cols-2 xl:grid-cols-3">
                <label className="grid gap-1">
                  <span className="theme-secondary-text text-xs font-medium">League</span>
                  <select
                    id="fixture-league"
                    aria-label="League"
                    value={selectedLeagueId}
                    onChange={(event) => setSelectedLeagueId(event.target.value)}
                    className="theme-input min-h-11 min-w-0 w-full rounded-xl border px-3 text-sm"
                  >
                    {memberships.map((membership) => (
                      <option key={membership.league.id} value={membership.league.id}>
                        {membership.league.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="theme-secondary-text text-xs font-medium">Tournament</span>
                  <select
                    id="fixture-tournament"
                    aria-label="Tournament"
                    value={selectedTournamentId}
                    onChange={(event) => {
                      setSelectedTournamentId(event.target.value);
                      setSelectedGroupId("ALL");
                      setSelectedMatchday("ALL");
                      setSelectedStage("ALL");
                      setSelectedTeam("ALL");
                      setExpandedResultMatchId(null);
                    }}
                    className="theme-input min-h-11 min-w-0 w-full rounded-xl border px-3 text-sm"
                  >
                    <option value="ALL">All Tournaments</option>
                    {tournaments.map((tournament) => (
                      <option key={tournament.id} value={tournament.id}>
                        {tournament.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="theme-secondary-text text-xs font-medium">Group</span>
                  <select
                    aria-label="Group"
                    value={selectedGroupId}
                    onChange={(event) => {
                      setSelectedGroupId(event.target.value);
                      setSelectedTeam("ALL");
                      setExpandedResultMatchId(null);
                    }}
                    className="theme-input min-h-11 min-w-0 w-full rounded-xl border px-3 text-sm"
                  >
                    <option value="ALL">All Groups</option>
                    {availableGroups.map(([id, name]) => (
                      <option key={id} value={id}>{name}</option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="theme-secondary-text text-xs font-medium">Matchday</span>
                  <select
                    aria-label="Matchday"
                    value={selectedMatchday}
                    onChange={(event) => setSelectedMatchday(event.target.value)}
                    className="theme-input min-h-11 min-w-0 w-full rounded-xl border px-3 text-sm"
                  >
                    <option value="ALL">All Matchdays</option>
                    {availableMatchdays.map((matchday) => {
                      const mdDate = formatMatchdayDateRange(
                        matchdayOptionDates.get(matchday) ?? [],
                        true,
                      );
                      return (
                        <option key={matchday} value={matchday}>
                          Matchday {matchday}{mdDate ? ` · ${mdDate}` : ''}
                        </option>
                      );
                    })}
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="theme-secondary-text text-xs font-medium">Stage</span>
                  <select
                    aria-label="Stage"
                    value={selectedStage}
                    onChange={(event) => setSelectedStage(event.target.value)}
                    className="theme-input min-h-11 min-w-0 w-full rounded-xl border px-3 text-sm"
                  >
                    <option value="ALL">All Stages</option>
                    <option value="LEAGUE">League / Round Robin</option>
                    <option value="GROUP_STAGE">Group Stage</option>
                    <option value="KNOCKOUT">Knockout</option>
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="theme-secondary-text text-xs font-medium">Team</span>
                  <select
                    aria-label="Team"
                    value={selectedTeam}
                    onChange={(event) => {
                      setSelectedTeam(event.target.value);
                      setExpandedResultMatchId(null);
                    }}
                    className="theme-input min-h-11 min-w-0 w-full rounded-xl border px-3 text-sm"
                  >
                    <option value="ALL">All Teams</option>
                    {availableTeams.map((team) => (
                      <option key={team} value={team}>{team}</option>
                    ))}
                  </select>
                </label>
              </div>
            </details>

            <section>
              <FcSectionHeading
                eyebrow={selectedMembership?.league.name}
                title="Match Schedule"
                action={
                  <span role="status" className="theme-secondary-text text-xs font-semibold tabular-nums">
                    {visibleFixtures.length} matches
                  </span>
                }
              />

              {loading ? (
                <div className="mt-4 grid gap-3 lg:grid-cols-2">
                  {[0, 1, 2, 3].map((value) => (
                    <div
                      key={value}
                      className="h-44 motion-safe:animate-pulse rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)]"
                    />
                  ))}
                </div>
              ) : visibleFixtures.length === 0 ? (
                <div className="mt-4">
                  <FcEmptyState
                    title="No matching fixtures"
                    description="Try another status, League or Tournament. Admins can generate fixtures through the Tournament workflow."
                    actionLabel="Open Tournaments"
                    actionHref="/tournaments"
                  />
                </div>
              ) : (
                <div className="mt-4 space-y-7">
                  {grouped.map(([label, items]) => (
                    <section key={label}>
                      <div className="flex items-center gap-3">
                        <h3 className="font-['Rajdhani','Space_Grotesk',sans-serif] text-xl font-black uppercase tracking-[0.03em]">
                          {label}
                        </h3>

                        <span className="h-px flex-1 bg-[var(--theme-border)]" />

                        <span className="theme-secondary-text text-xs font-semibold tabular-nums">
                          {items.length}
                        </span>
                      </div>

                      <div className="premium-fixture-ledger mt-3">
                        {items.map((fixture) => {
                          const home = entryName(fixture.home);

                          const away = entryName(fixture.away);

                          const href = fixture.match?.id
                            ? `/matches/${fixture.match.id}`
                            : `/tournaments/${fixture.tournamentId}/fixtures`;

                          const cancelled = isCancelledFixture(fixture);
                          const completed =
                            fixtureFilter(fixture) === "COMPLETED";
                          const displayScore =
                            fixture.match?.officialScore ?? fixture.match?.confirmedResult;
                          const liveProgress =
                            fixtureFilter(fixture) === "LIVE"
                              ? liveProgressLabel(fixture.match)
                              : null;

                          return (
                            <article
                              key={fixture.id}
                              className="group theme-panel rounded-2xl border border-[var(--theme-border)] p-4 shadow-sm transition duration-200 hover:border-sky-500/45 dark:bg-[#081320] dark:hover:border-[#38bdf8]/45 dark:hover:bg-[#0c1a2c] sm:p-5"
                            >
                              <Link
                                href={href}
                                onClick={() => persistCurrentViewState(window.scrollY)}
                                className="block"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div>
                                    <p className="text-xs font-semibold text-sky-700 dark:text-[#38BDF8]">
                                      {fixture.tournamentName}
                                    </p>

                                    <p className="mt-1 text-xs theme-muted">
                                      {legFormatLabel(fixture.legType, fixture.competitionFormat)} · {fixture.roundName}
                                      {fixture.group
                                        ? ` · ${fixture.group.name}`
                                        : ""}
                                    </p>
                                  </div>

                                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                                    {liveProgress ? (
                                      <span className="theme-tone-warning rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums">
                                        {liveProgress}
                                      </span>
                                    ) : null}
                                    <FcStatusBadge
                                      label={
                                        fixtureFilter(fixture) === "LIVE"
                                          ? "LIVE"
                                          : fixture.match?.status || fixture.status
                                      }
                                      tone={statusTone(fixture)}
                                    />
                                  </div>
                                </div>

                              </Link>

                                <div className="premium-fixture-sides mt-5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
                                  <FixtureTeamButton entry={fixture.home} name={home} fixtureId={fixture.id} side="HOME" reverse />

                                  <span className="rounded-lg border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-[10px] font-black text-sky-700 dark:border-[#38bdf8]/25 dark:bg-[#38bdf8]/10 dark:text-[#bae6fd]">
                                     {displayScore
                                       ? `${displayScore.homeScore} – ${displayScore.awayScore}`
                                       : cancelled
                                         ? "Cancelled"
                                         : completed
                                           ? "Result pending"
                                           : "VS"}
                                  </span>

                                  <FixtureTeamButton entry={fixture.away} name={away} fixtureId={fixture.id} side="AWAY" />
                                </div>

                              <div className="mt-5 flex flex-col gap-3 border-t border-[var(--theme-border)] pt-4 sm:flex-row sm:items-end sm:justify-between">
                                <div>
                                  <p className="theme-text text-xs font-black">
                                    {formatFixtureDateLong(fixture.scheduledAt) ??
                                      "Schedule pending"}
                                  </p>

                                  <p className="mt-1 text-[10px] theme-muted">
                                    {fixture.venue || fixture.fixtureCode}
                                  </p>
                                </div>

                                <div className="flex flex-wrap gap-2">
                                  <Link
                                    href={href}
                                    onClick={() => persistCurrentViewState(window.scrollY)}
                                    className="theme-secondary-button inline-flex min-h-10 items-center justify-center rounded-[10px] border px-3.5 text-xs font-semibold transition hover:border-sky-500/45"
                                  >
                                    View Match
                                  </Link>

                                  {fixture.match?.id && !cancelled ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedResultMatchId((current) =>
                                          current === fixture.match?.id
                                            ? null
                                            : (fixture.match?.id ?? null),
                                        )
                                      }
                                      className={`inline-flex min-h-10 items-center justify-center rounded-[10px] px-3.5 text-xs font-semibold transition ${
                                        completed
                                          ? "border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:border-emerald-400/25 dark:bg-emerald-400/[0.08] dark:text-emerald-300"
                                          : "theme-primary-button"
                                      }`}
                                    >
                                      {expandedResultMatchId ===
                                      fixture.match.id
                                        ? "Close Result"
                                        : completed
                                          ? "View Result"
                                          : "Update Result"}
                                    </button>
                                  ) : cancelled ? null : (
                                    <span className="theme-muted inline-flex min-h-10 items-center rounded-[10px] border border-[var(--theme-border)] px-3.5 text-xs font-medium">
                                      Match not ready
                                    </span>
                                  )}
                                </div>
                              </div>

                              {fixture.match?.id &&
                              expandedResultMatchId === fixture.match.id ? (
                                <InlineResultPanel
                                  matchId={fixture.match.id}
                                  homeName={home}
                                  awayName={away}
                                  completed={completed}
                                  matchHref={href}
                                  onSaved={() =>
                                    refreshTournamentFixtures()
                                  }
                                />
                              ) : null}
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                  {visibleFixtures.length > renderLimit ? <button type="button" className="theme-secondary-button min-h-11 w-full rounded-xl border px-4 py-3 font-semibold" onClick={() => setRenderPage({ key: filterKey, limit: renderLimit + 40 })}>Show more matches ({visibleFixtures.length - renderLimit} remaining)</button> : null}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
