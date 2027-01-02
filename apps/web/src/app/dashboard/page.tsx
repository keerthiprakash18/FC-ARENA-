"use client";
import { TournamentRegistrationSummary } from '@/components/tournaments/registration-summary';
import { ArenaHubCards, ArenaHubTicker } from '@/components/fc/arena-hub-strip';
import { EventCupPopup } from '@/components/event-cup/event-cup-popup';
import { cosmeticBadge, cosmeticTitle } from '@/lib/daily-rewards';
import {
  PrestigeCrestRow,
  StoreBadgeEmblem,
  type CompactPrestige,
} from '@/components/experience/prestige-kit';

import { PlayerOnboarding } from "@/components/fc/player-onboarding";
import { PersonalAwardRanks, type PersonalAwardRankMetric } from "@/components/fc/personal-award-ranks";
import {
  fantasyPoints,
  fantasyRead,
  type FantasyContestCard,
  type FantasyManagerProfile,
} from "@/components/fantasy/fantasy-api";
import { getMatchdayGuidance, type MatchdayState } from "@/lib/matchday-guidance";
import Link from "next/link";
import heroStyles from "./career-hero.module.css";
import v4Styles from "./v4-broadcast.module.css";
import { useActiveLeague } from '@/lib/active-league';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/app/app-shell";
import { BirthdayCelebration } from "@/components/profile/birthday-celebration";
import { FixtureTeamButton } from '@/components/tournaments/fixture-team-button';

import type { FcIconName } from "@/components/fc/fc-icons";

import { FcIcon } from "@/components/fc/fc-icons";

import {
  FcCrest,
  FcErrorState,
  FcLoadingScreen,
  FcPanel,
  FcQuickActionTile,
  FcSkeleton,
  FcStatusBadge,
} from "@/components/fc/fc-ui";

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
  seedMyLeaguesCache,
} from "@/lib/auth-client";

interface CareerData {
  profile: {
    playerCode: string | null;
    profileImageUrl: string | null;

    identity: {
      inGameName: string;
      isVerified: boolean;
    } | null;

    primaryLeague: {
      league: {
        id: string;
        name: string;
        code: string;
        logoUrl: string | null;
        region: string | null;
      };
    } | null;

    secondaryLeague: {
      league: {
        id: string;
        name: string;
        code: string;
        logoUrl: string | null;
        region: string | null;
      };
    } | null;
  };

  lifetimeStatistics: {
    matches: number;
    wins: number;
    draws: number;
    losses: number;
    goalsFor: number;
    goalsAgainst: number;
    goalDifference: number;
    winRate: number;
    achievements?: number;
    tournaments?: number;
  };

  tournamentHistory: Array<{
    tournament: {
      id: string;
    };

    registration: {
      id: string;
      entryName: string | null;
    };
  }>;

  matchHistory: Array<{
    id: string;
    outcome: "W" | "D" | "L";
    confirmedAt: string;

    tournament: {
      name: string;

      league: {
        name: string;
      };
    };

    home: {
      name: string;
      score: number;
    };

    away: {
      name: string;
      score: number;
    };
  }>;
}

interface Membership {
  membershipType: "PRIMARY" | "SECONDARY";

  adminRole: "OWNER" | "ADMIN" | null;

  league: {
    id: string;
    name: string;
    code: string;
    logoUrl?: string | null;
    region: string | null;
    members: number;
    maxMembers: number;
  };
}

interface Tournament {
  id: string;
  name: string;
  code: string;
  logoUrl?: string | null;
  status: string;
  format: string;
  competitionFormat?: string;
  approvedEntries: number;
  pendingEntries?: number;
  registeredEntries?: number;
  canManageParticipants?: boolean;
  maxEntries: number;
  startAt: string | null;
}

interface FixtureEntry {
  id: string;
  entryName: string | null;
  entryLogoUrl?: string | null;

  members: Array<{
    id: string;
    fullName: string;
    inGameName: string | null;
  }>;
}

interface Fixture {
  id: string;
  sequence: number;
  matchday: number | null;
  roundName: string;
  status: string;
  scheduledAt: string | null;
  home: FixtureEntry | null;
  away: FixtureEntry | null;

  match: {
    id: string;
    status: string;
    completedGames?: number | null;
    expectedGames?: number | null;
    pendingVerification?: boolean;
  } | null;
}

interface DashboardTournament extends Tournament {
  leagueId: string;
  leagueName: string;
}

interface DashboardFixture extends Fixture {
  tournamentId: string;
  leagueId: string;
  tournamentName: string;
  leagueName: string;
}

type DashboardSection = "nextMatch" | "league" | "activeTournament" | "stats" | "quickActions" | "activity";

type NextFixtureKind = MatchdayState;

const fixtureHeadings: Record<NextFixtureKind, string> = {
  LIVE: "Live Match",
  TODAY: "Today's Match",
  UPCOMING: "Next Match",
  POSTPONED: "Match Status",
  UNSCHEDULED: "Fixture Ready",
  PENDING: "Pending Match",
};

const TERMINAL_FIXTURE_STATUSES = new Set(["COMPLETED", "CANCELLED"]);
const LIVE_FIXTURE_STATUSES = new Set(["LIVE", "IN_PROGRESS"]);

function fixtureStatus(fixture: DashboardFixture) {
  const matchStatus = fixture.match?.status?.toUpperCase();
  const fixtureStatusValue = fixture.status.toUpperCase();

  if (TERMINAL_FIXTURE_STATUSES.has(fixtureStatusValue)) return fixtureStatusValue;
  if (matchStatus && TERMINAL_FIXTURE_STATUSES.has(matchStatus)) return matchStatus;

  if (matchStatus && LIVE_FIXTURE_STATUSES.has(matchStatus)) {
    return matchStatus;
  }

  if (LIVE_FIXTURE_STATUSES.has(fixtureStatusValue)) {
    return fixtureStatusValue;
  }

  if (fixtureStatusValue === "POSTPONED") return fixtureStatusValue;

  if (matchStatus && matchStatus !== "UNSCHEDULED") {
    return matchStatus;
  }

  return fixtureStatusValue;
}

function entryName(entry: FixtureEntry | null) {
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

function fixtureIsRelevant(fixture: DashboardFixture) {
  return !TERMINAL_FIXTURE_STATUSES.has(fixtureStatus(fixture));
}

function fixtureTime(fixture: DashboardFixture) {
  if (!fixture.scheduledAt) {
    return null;
  }

  const timestamp = new Date(fixture.scheduledAt).getTime();
  return Number.isNaN(timestamp) ? null : timestamp;
}

function sortByFixtureTime(first: DashboardFixture, second: DashboardFixture) {
  const firstTime = fixtureTime(first);
  const secondTime = fixtureTime(second);

  if (firstTime === null && secondTime === null) {
    return first.sequence - second.sequence;
  }

  if (firstTime === null) {
    return 1;
  }

  if (secondTime === null) {
    return -1;
  }

  return firstTime! - secondTime! || first.sequence - second.sequence;
}

function isLiveFixture(fixture: DashboardFixture) {
  return LIVE_FIXTURE_STATUSES.has(fixtureStatus(fixture));
}

function isPostponedFixture(fixture: DashboardFixture) {
  return fixtureStatus(fixture) === "POSTPONED";
}

function isUnscheduledFixture(fixture: DashboardFixture) {
  return fixtureTime(fixture) === null && !isLiveFixture(fixture) && !isPostponedFixture(fixture);
}

function isFutureScheduledFixture(fixture: DashboardFixture, nowMs: number) {
  const scheduledAt = fixtureTime(fixture);

  return (
    scheduledAt !== null &&
    scheduledAt >= nowMs &&
    !isPostponedFixture(fixture) && fixtureIsRelevant(fixture)
  );
}

function localDateKey(value: Date) {
  return `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
}

function isToday(value: string | null, nowMs: number) {
  if (!value) {
    return false;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return false;
  }

  return localDateKey(date) === localDateKey(new Date(nowMs));
}

function fixtureKind(fixture: DashboardFixture, nowMs: number): NextFixtureKind {
  if (isLiveFixture(fixture)) {
    return "LIVE";
  }

  if (isPostponedFixture(fixture)) {
    return "POSTPONED";
  }

  if (isUnscheduledFixture(fixture)) {
    return "UNSCHEDULED";
  }

  if ((fixtureTime(fixture) ?? nowMs) < nowMs && !isToday(fixture.scheduledAt, nowMs)) return "PENDING";

  return isToday(fixture.scheduledAt, nowMs) ? "TODAY" : "UPCOMING";
}

function liveProgressLabel(
  match: DashboardFixture["match"],
): string {
  if (match?.pendingVerification) {
    return "Pending verify";
  }

  const completed = match?.completedGames;
  const expected = match?.expectedGames;
  if (
    typeof completed === "number" &&
    typeof expected === "number" &&
    expected > 0
  ) {
    return completed >= expected
      ? `${completed}/${expected} · Submit`
      : `${completed}/${expected} played`;
  }

  return "Live now";
}

function formatFixtureDateOnly(value: string | null) {
  if (!value) {
    return "Schedule pending";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Schedule pending";
  }

  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatFixtureDayLabel(value: string | null, nowMs: number) {
  if (!value) {
    return "Date pending";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Date pending";
  }

  if (localDateKey(date) === localDateKey(new Date(nowMs))) {
    return "Today";
  }

  const nowDate = new Date(nowMs);
  const startToday = Date.UTC(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  const startTarget = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((startTarget - startToday) / 86_400_000);

  if (diffDays === 1) {
    return "Tomorrow";
  }

  return formatFixtureDateOnly(value);
}

function fixtureBelongsToUser(
  fixture: DashboardFixture,
  userId: string,
  registrationId: string | null,
) {
  if (
    registrationId &&
    (fixture.home?.id === registrationId || fixture.away?.id === registrationId)
  ) {
    return true;
  }

  return [
    ...(fixture.home?.members ?? []),

    ...(fixture.away?.members ?? []),
  ].some((member) => member.id === userId);
}

function SectionTitle({
  icon,
  title,
  href,
  linkLabel = "View All →",
}: {
  icon: FcIconName;
  title: string;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0">
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          className="theme-soft-accent grid h-8 w-8 shrink-0 place-items-center rounded-lg border sm:h-9 sm:w-9"
          aria-hidden="true"
        >
          <FcIcon name={icon} size={17} />
        </span>

        <h2 className="home-section-title theme-text fc-display font-semibold">
          {title}
        </h2>
      </div>

      {href ? (
        <Link
          href={href}
          className="theme-text-link inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-xs font-medium transition"
        >
          {linkLabel}
        </Link>
      ) : null}
    </div>
  );
}

export default function DashboardPage() {

  const [user, setUser] = useState<CurrentUser | null>(null);

  const [career, setCareer] = useState<CareerData | null>(null);

  const [memberships, setMemberships] = useState<Membership[]>([]);

  const [selectedLeagueId, setSelectedLeagueId] = useActiveLeague(user?.id, memberships);

  const [tournaments, setTournaments] = useState<DashboardTournament[]>([]);

  const [fixtures, setFixtures] = useState<DashboardFixture[]>([]);

  const [selectedFixture, setSelectedFixture] = useState<{ leagueId: string; id: string } | null>(null);

  const [selectedTournament, setSelectedTournament] = useState<{ leagueId: string; id: string } | null>(null);

  const [hiddenSections, setHiddenSections] = useState<DashboardSection[]>([]);


  const [retryCount, setRetryCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [awardRanks, setAwardRanks] = useState<{
    tournamentId: string;
    tournamentName: string;
    boot: PersonalAwardRankMetric | null;
    glove: PersonalAwardRankMetric | null;
  } | null>(null);
  const [awardsLoading, setAwardsLoading] = useState(false);
  const [equippedCosmetics, setEquippedCosmetics] = useState<{ badge: string | null; title: string | null } | null>(null);
  const [equippedPrestige, setEquippedPrestige] = useState<CompactPrestige | null>(null);
  const [fantasySummary, setFantasySummary] = useState<{
    pts: number;
    contestName: string;
    roundName: string | null;
    joined: boolean;
    href: string;
  } | null>(null);

  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 5 * 60_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    const controller = new AbortController();
    const loadCosmetics = () => {
      authenticatedRequest<{
        data?: {
          cosmetics?: { badge?: string | null; title?: string | null };
          prestige?: CompactPrestige | null;
        };
      }>('/experience/me', { signal: controller.signal })
        .then((res) => {
          if (!active) return;
          const c = res.data?.cosmetics;
          if (c) setEquippedCosmetics({ badge: c.badge ?? null, title: c.title ?? null });
          setEquippedPrestige(res.data?.prestige ?? null);
        })
        .catch(() => {});
    };
    loadCosmetics();
    window.addEventListener('fc-arena:cosmetics-changed', loadCosmetics);
    return () => {
      active = false;
      controller.abort();
      window.removeEventListener('fc-arena:cosmetics-changed', loadCosmetics);
    };
  }, [user?.id]);

  const initialLoad = useRecoverableLoad(async signal => {
    if (!career) setLoading(true);
    try {
      const [currentUser, summary, preferencesResult] = await Promise.all([
        getCurrentUser({ signal }),
        authenticatedRequest<{ data: { career: CareerData; memberships: Membership[];
          tournaments: DashboardTournament[]; fixtures: DashboardFixture[] } }>("/players/me/dashboard", { signal }),
        authenticatedRequest<{ data: { preferences: { hiddenSections: DashboardSection[] } } }>(
          "/auth/preferences/dashboard", { signal },
        ).catch(() => null),
      ]);
      if (signal.aborted) return;
      seedMyLeaguesCache(summary.data.memberships, currentUser.id);
      if (preferencesResult?.data?.preferences?.hiddenSections) {
        setHiddenSections(preferencesResult.data.preferences.hiddenSections);
      }
      setUser(currentUser); setCareer(summary.data.career); setMemberships(summary.data.memberships);
      setTournaments(summary.data.tournaments); setFixtures(summary.data.fixtures); setNowMs(Date.now());
    } finally { if (!signal.aborted) setLoading(false); }
  }, String(retryCount));
  const error = initialLoad.error;
  const reloadDashboard = initialLoad.reload;

  // Revalidate without hiding loaded cards, running offline/background requests,
  // or issuing duplicate requests on focus + visibility + online events.
  useEffect(() => {
    if (!user?.id) return;
    let lastRefreshAt = Date.now();
    const minimumGapMs = 15_000;
    const refresh = () => {
      if (navigator.onLine === false || document.visibilityState === 'hidden') return;
      const current = Date.now();
      if (current - lastRefreshAt < minimumGapMs) return;
      lastRefreshAt = current;
      void reloadDashboard();
    };
    const markOffline = () => { lastRefreshAt = 0; };
    // A one-minute fallback reduces background traffic while retaining
    // prompt focus/online refreshes. Live match state is linked separately.
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    window.addEventListener('offline', markOffline);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('offline', markOffline);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user?.id, reloadDashboard]);

  const primaryMembership = useMemo(
    () =>
      memberships.find(
        (membership) => membership.membershipType === "PRIMARY",
      ) ??
      memberships[0] ??
      null,
    [memberships],
  );

  const selectedMembership = useMemo(
    () =>
      memberships.find(
        (membership) => membership.league.id === selectedLeagueId,
      ) ?? primaryMembership,
    [memberships, primaryMembership, selectedLeagueId],
  );

  const scopedTournaments = useMemo(
    () =>
      selectedMembership
        ? tournaments.filter(
            (tournament) => tournament.leagueId === selectedMembership.league.id,
          )
        : tournaments,
    [selectedMembership, tournaments],
  );

  const scopedTournamentIds = useMemo(
    () => new Set([
      ...scopedTournaments.map((tournament) => tournament.id),
      ...fixtures.filter(fixture => fixture.leagueId === selectedMembership?.league.id).map(fixture => fixture.tournamentId),
    ]),
    [scopedTournaments, fixtures, selectedMembership],
  );

  const openScopedTournaments = useMemo(
    () =>
      scopedTournaments.filter(
        (tournament) => !["COMPLETED", "CANCELLED"].includes(tournament.status),
      ),
    [scopedTournaments],
  );

  const defaultActiveTournament = useMemo(
    () =>
      openScopedTournaments.find(tournament => fixtures.some(fixture => fixture.tournamentId === tournament.id)) ??
      scopedTournaments.find(tournament => fixtures.some(fixture => fixture.tournamentId === tournament.id)) ??
      scopedTournaments.find(tournament => career?.tournamentHistory.some(entry => entry.tournament.id === tournament.id)) ??
      openScopedTournaments[0] ??
      scopedTournaments.find(
        (tournament) => !["COMPLETED", "CANCELLED"].includes(tournament.status),
      ) ??
      null,
    [openScopedTournaments, scopedTournaments, fixtures, career],
  );

  const activeTournament = useMemo(
    () =>
      (selectedTournament?.leagueId === selectedLeagueId
        ? scopedTournaments.find(tournament => tournament.id === selectedTournament.id)
        : null) ?? defaultActiveTournament,
    [selectedTournament, selectedLeagueId, scopedTournaments, defaultActiveTournament],
  );

  const registrationIdsByTournament = useMemo(
    () =>
      new Map(
        (career?.tournamentHistory ?? []).map((entry) => [
          entry.tournament.id,

          entry.registration.id,
        ]),
      ),
    [career],
  );

  const personalRelevantFixtures = useMemo(() => {
    if (!user) {
      return [];
    }

    // Always include the player's own LIVE matches across all leagues so
    // browsing another league never silently hides an active game on Home.
    const scopedFixtures = fixtures.filter(
      (fixture) => scopedTournamentIds.has(fixture.tournamentId) || isLiveFixture(fixture),
    );

    return scopedFixtures
      .filter(
        (fixture) =>
          fixtureIsRelevant(fixture) &&
          fixtureBelongsToUser(
            fixture,
            user.id,
            registrationIdsByTournament.get(fixture.tournamentId) ?? null,
          ),
      )
      .sort(sortByFixtureTime);
  }, [fixtures, registrationIdsByTournament, scopedTournamentIds, user]);

  // Keep every open match reachable. A stable ID preserves the selected match
  // during background refreshes; a completed/removed match falls back to the next.
  const browsableFixtures = useMemo(() => {
    const priority = (fixture: DashboardFixture) => isLiveFixture(fixture) ? 0
      : isToday(fixture.scheduledAt, nowMs) && !isPostponedFixture(fixture) && fixtureIsRelevant(fixture) ? 1
      : isFutureScheduledFixture(fixture, nowMs) ? 2
      : isPostponedFixture(fixture) ? 4
      : isUnscheduledFixture(fixture) ? 5 : 3;
    return [...personalRelevantFixtures].sort((first, second) =>
      priority(first) - priority(second) || sortByFixtureTime(first, second) || first.id.localeCompare(second.id));
  }, [personalRelevantFixtures, nowMs]);
  const pinnedFixture = selectedFixture
    ? browsableFixtures.find(fixture => fixture.id === selectedFixture.id) ?? null
    : null;
  const selectedFixtureIndex =
    pinnedFixture &&
    (pinnedFixture.leagueId === selectedMembership?.league.id || isLiveFixture(pinnedFixture))
      ? browsableFixtures.indexOf(pinnedFixture) : -1;
  const fixtureIndex = Math.max(0, selectedFixtureIndex);
  const nextFixture = browsableFixtures[fixtureIndex] ?? null;
  const nextFixtureKind = nextFixture
    ? fixtureKind(nextFixture, nowMs)
    : null;
  const matchdayGuidance = nextFixtureKind ? getMatchdayGuidance(nextFixtureKind) : null;

  const activeTournamentNextFixture = useMemo(() => {
    if (!activeTournament) {
      return null;
    }

    return (
      browsableFixtures.find(
          (fixture) =>
            fixture.tournamentId === activeTournament.id &&
            fixtureIsRelevant(fixture),
      ) ?? null
    );
  }, [activeTournament, browsableFixtures]);

  // Load personal Golden Boot and Golden Glove ranks from the aggregate live-races endpoint.
  useEffect(() => {
    const userId = user?.id;
    const tournamentId = activeTournament?.id;
    const tournamentName = activeTournament?.name;
    if (!userId || !tournamentId) {
      setAwardRanks(null);
      return;
    }
    const controller = new AbortController();
    setAwardsLoading(true);
    void authenticatedRequest<{
      data: {
        races: Array<{
          tournament: { id: string; name: string };
          data: {
            available: boolean;
            goldenBoot: Array<{ userId: string; position: number; goals: number }>;
            goldenGlove: Array<{ userId: string; position: number; cleanSheets: number }>;
            verifiedScoreRaces?: {
              scope: 'PLAYER' | 'TEAM';
              goldenBoot: Array<{ id: string; position: number; goals: number }>;
              goldenGlove: Array<{ id: string; position: number; cleanSheets: number }>;
            };
          };
        }>;
      };
    }>("/awards/live-races?limit=12", { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        const races = res.data?.races ?? [];
        const matched = races.find((entry) => entry.tournament.id === tournamentId);
        if (!matched) {
          setAwardRanks({ tournamentId, tournamentName: tournamentName ?? "", boot: null, glove: null });
          return;
        }
        if (matched.data?.available) {
          const bootRows = matched.data.goldenBoot ?? [];
          const gloveRows = matched.data.goldenGlove ?? [];
          const myBoot = bootRows.find((r) => r.userId === userId);
          const myGlove = gloveRows.find((r) => r.userId === userId);
          setAwardRanks({
            tournamentId: matched.tournament.id,
            tournamentName: matched.tournament.name || tournamentName || "",
            boot: myBoot
              ? { rank: myBoot.position, total: bootRows.length, value: myBoot.goals, leaderValue: bootRows[0]?.goals ?? 0 }
              : { rank: null, total: bootRows.length, value: 0, leaderValue: bootRows[0]?.goals ?? 0 },
            glove: myGlove
              ? { rank: myGlove.position, total: gloveRows.length, value: myGlove.cleanSheets, leaderValue: gloveRows[0]?.cleanSheets ?? 0 }
              : { rank: null, total: gloveRows.length, value: 0, leaderValue: gloveRows[0]?.cleanSheets ?? 0 },
          });
          return;
        }
        const verified = matched.data?.verifiedScoreRaces;
        if (verified?.scope === "PLAYER") {
          const bootRows = verified.goldenBoot ?? [];
          const gloveRows = verified.goldenGlove ?? [];
          const myBoot = bootRows.find((r) => r.id === userId);
          const myGlove = gloveRows.find((r) => r.id === userId);
          setAwardRanks({
            tournamentId: matched.tournament.id,
            tournamentName: matched.tournament.name || tournamentName || "",
            boot: myBoot
              ? { rank: myBoot.position, total: bootRows.length, value: myBoot.goals, leaderValue: bootRows[0]?.goals ?? 0 }
              : { rank: null, total: bootRows.length, value: 0, leaderValue: bootRows[0]?.goals ?? 0 },
            glove: myGlove
              ? { rank: myGlove.position, total: gloveRows.length, value: myGlove.cleanSheets, leaderValue: gloveRows[0]?.cleanSheets ?? 0 }
              : { rank: null, total: gloveRows.length, value: 0, leaderValue: gloveRows[0]?.cleanSheets ?? 0 },
          });
          return;
        }
        setAwardRanks({ tournamentId, tournamentName: tournamentName ?? "", boot: null, glove: null });
      })
      .catch(() => {
        if (!controller.signal.aborted) setAwardRanks(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAwardsLoading(false);
      });
    return () => controller.abort();
  }, [user?.id, activeTournament?.id, activeTournament?.name]);

  // Load lightweight Fantasy round snapshot when Arena Fantasy feature is enabled.
  useEffect(() => {
    if (!user?.id || user.features?.arenaFantasy !== true) {
      setFantasySummary(null);
      return;
    }
    const controller = new AbortController();
    void Promise.all([
      fantasyRead<{ contests: FantasyContestCard[] }>('/contests', controller.signal),
      fantasyRead<FantasyManagerProfile>('/me', controller.signal),
    ])
      .then(([contestsRes, profileRes]) => {
        if (controller.signal.aborted) return;
        const contests = contestsRes.contests ?? [];
        const activeContest = contests.find((c) => c.joined && c.status === 'OPEN') ?? contests.find((c) => c.status === 'OPEN') ?? contests[0];
        const totalPts = (profileRes.entries ?? []).reduce((sum, entry) => sum + (entry.points ?? 0), 0);
        const joined = Boolean(activeContest?.joined || (profileRes.entries?.length ?? 0) > 0);
        setFantasySummary({
          pts: totalPts,
          contestName: activeContest?.name ?? 'Arena Fantasy',
          roundName: activeContest?.currentRound?.name ?? null,
          joined,
          href: joined && activeContest ? `/fantasy/${activeContest.id}` : '/fantasy',
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFantasySummary(null);
      });
    return () => controller.abort();
  }, [user?.id, user?.features?.arenaFantasy]);

  if (error) return (
    <AppShell>
      <FcErrorState title="Dashboard unavailable" message={error} busy={loading} onRetry={() => setRetryCount(count => count + 1)} />
    </AppShell>
  );

  if (loading || !user || !career) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcLoadingScreen label="Loading Home..." embedded>
          <div className="fc-home-loading-hero">
            <FcSkeleton className="h-4 w-20" />
            <FcSkeleton className="h-9 w-64 max-w-[70%]" />
            <FcSkeleton className="h-11 w-36 max-w-full" />
          </div>
          <div className="theme-panel fc-home-loading-match">
            <FcSkeleton className="h-4 w-28" />
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
              <FcSkeleton className="h-12 w-full" />
              <FcSkeleton className="h-4 w-6" />
              <FcSkeleton className="h-12 w-full" />
            </div>
            <FcSkeleton className="h-11 w-36 max-w-full" />
          </div>
        </FcLoadingScreen>
      </AppShell>
    );
  }

  const inGameName =
    career.profile.identity?.inGameName ||
    user.player?.identity?.inGameName ||
    user.fullName;

  const playerCode =
    career.profile.playerCode || user.player?.playerCode || "Pending";

  const stats = career.lifetimeStatistics;

  const isLeagueAdmin = Boolean(selectedMembership?.adminRole);

  const leagueLogo =
    selectedMembership?.league.logoUrl ??
    (selectedMembership &&
    career.profile.primaryLeague?.league.id === selectedMembership.league.id
      ? career.profile.primaryLeague.league.logoUrl
      : selectedMembership &&
          career.profile.secondaryLeague?.league.id === selectedMembership.league.id
        ? career.profile.secondaryLeague.league.logoUrl
        : null);

  const cupHref = selectedMembership ? '/tournaments?leagueId=' + selectedMembership.league.id : '/tournaments';
  const createTournamentHref = isLeagueAdmin && selectedMembership
    ? '/tournaments/studio?leagueId=' + selectedMembership.league.id
    : cupHref;

  const progress =
    activeTournament && activeTournament.maxEntries > 0
      ? Math.min(
          100,
          (activeTournament.approvedEntries / activeTournament.maxEntries) *
            100,
        )
      : 0;

  const recentActivity = career.matchHistory.slice(0, 3);
  const isVisible = (section: DashboardSection) => !hiddenSections.includes(section);
  const showNextMatch = isVisible("nextMatch") && Boolean(nextFixture);
  const showLeague = isVisible("league") && Boolean(selectedMembership);
  const showTournament = isVisible("activeTournament") && Boolean(activeTournament);
  const showRegistrationSummary = activeTournament && (
    activeTournament.canManageParticipants ||
    (activeTournament.pendingEntries ?? 0) > 0 ||
    (activeTournament.registeredEntries ?? activeTournament.approvedEntries) > activeTournament.approvedEntries
  );
  const tournamentFixture = showNextMatch && nextFixture?.id === activeTournamentNextFixture?.id
    ? null
    : activeTournamentNextFixture;
  const hasProfile = Boolean(career.profile.identity || user.player?.identity);
  const heroAction = nextFixture
    ? showNextMatch
      ? { href: "#dashboard-next-match", label: "See match details ↓", jump: true }
      : { href: nextFixture.match?.id ? `/matches/${nextFixture.match.id}` : `/tournaments/${nextFixture.tournamentId}/fixtures`, label: "Open Match Centre →", jump: false }
    : !hasProfile
      ? { href: "/profile", label: "Complete Profile →", jump: false }
      : !selectedMembership
        ? { href: "/leagues", label: "Join a League →", jump: false }
        : { href: activeTournament ? "/fixtures" : "/tournaments", label: activeTournament ? "View Fixtures →" : "Browse Tournaments →", jump: false };
  const emptyUpdates = [
    ...(isVisible("league") && !selectedMembership ? [{ key: "league", icon: "league" as FcIconName, title: "My League", description: "No active League", href: "/leagues", action: "Find a league" }] : []),
    ...(isVisible("activeTournament") && !activeTournament ? [{ key: "tournament", icon: "tournament" as FcIconName, title: "Active Tournament", description: "No active tournament", href: "/tournaments", action: "Browse cups" }] : []),
    ...(isVisible("nextMatch") && !nextFixture ? [{ key: "fixture", icon: "fixtures" as FcIconName, title: "Next Match", description: "No upcoming matches scheduled", href: "/fixtures", action: "Fixtures" }] : []),
  ];

  const nextActions = [
    ...(!hasProfile ? [{
      id: 'profile',
      label: 'Complete player profile',
      description: 'Finish your player identity before joining competitions.',
      href: '/profile',
    }] : []),
    ...(!selectedMembership ? [{
      id: 'join',
      label: 'Join a league',
      description: 'Find or join a league to see fixtures and rankings.',
      href: '/leagues',
    }] : []),
    ...(nextFixture ? [{
      id: 'match',
      label: nextFixtureKind === 'LIVE' ? 'Open live match' : nextFixtureKind === 'PENDING' ? 'Check pending fixture' : 'See your next fixture',
      description: `${nextFixture.tournamentName} · ${nextFixture.roundName}`,
      href: nextFixture.match?.id
        ? `/matches/${nextFixture.match.id}`
        : `/tournaments/${nextFixture.tournamentId}/fixtures`,
    }] : []),
    ...(isLeagueAdmin && activeTournament && (activeTournament.pendingEntries ?? 0) > 0 ? [{
      id: 'approvals',
      label: 'Review tournament entries',
      description: `${activeTournament.pendingEntries} registration(s) awaiting review.`,
      href: `/tournaments/${activeTournament.id}/teams`,
    }] : []),
  ].filter(action => action.href !== heroAction.href && !(showNextMatch && action.id === 'match')).slice(0, 3);

  const nextMatchHref = nextFixture
    ? nextFixture.match?.id
      ? `/matches/${nextFixture.match.id}`
      : `/tournaments/${nextFixture.tournamentId}/fixtures`
    : "/fixtures";

  return (
    <AppShell
      currentUser={user}
      playerName={inGameName}
      playerRole={selectedMembership?.adminRole || "Player"}
    >
      <div className={`fc-dashboard-page premium-dashboard fc-dashboard-classic relative grid gap-3 sm:gap-4 ${v4Styles.shell}`}>
        <BirthdayCelebration
          variant="spotlight"
          currentUser={user}
          playerName={inGameName}
          playerImageUrl={career.profile.profileImageUrl}
          leagueName={selectedMembership?.league.name ?? null}
        />
        <ArenaHubTicker />
        {initialLoad.refreshError ? (
          <div role="status" className="theme-notice theme-notice-warning flex items-center justify-between gap-3 rounded-xl px-3.5 py-2 text-xs">
            <span>{initialLoad.refreshError}</span>
            <button type="button" className="font-bold underline" onClick={() => void reloadDashboard()}>
              Retry
            </button>
          </div>
        ) : null}
        {/* 1. Integrated Athlete Hero + Stadium Floodlight Matchday Spotlight */}
        <div className="fc-dashboard-spotlight" data-has-match={showNextMatch}>
          <section className={`fc-dashboard-hero premium-home-hero ${heroStyles.hero}`} data-has-match={showNextMatch}>
            <div className="home-hero-layout relative grid items-center">
              <div className="min-w-0">
                <div className="flex items-center gap-3">
                  <span className={v4Styles.heroCrest}>
                    <FcCrest
                      name={inGameName}
                      imageUrl={career.profile.profileImageUrl}
                      size="md"
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h1 className="theme-text break-words font-bold tracking-[-0.025em]">
                        <span className="home-welcome">Welcome back, </span><span className="home-player-name">{inGameName}</span>
                      </h1>
                      <span className={v4Styles.proBadge}>
                        {career.profile.identity?.isVerified ? "PRO" : playerCode}
                      </span>
                      {user.status !== "ACTIVE" ? <FcStatusBadge label={user.status} tone="amber" /> : null}
                    </div>
                    <p className="theme-secondary-text mt-0.5 truncate text-xs font-medium">
                      {selectedMembership?.league.name ? `${selectedMembership.league.name} · ${playerCode}` : `Player ID · ${playerCode}`}
                    </p>
                    {equippedPrestige?.badges?.length ? (
                      <div className="mt-1.5 flex max-w-full flex-wrap items-center gap-1.5">
                        <PrestigeCrestRow prestige={equippedPrestige} max={3} compact />
                      </div>
                    ) : null}
                    {equippedCosmetics && (cosmeticTitle(equippedCosmetics.title) || cosmeticBadge(equippedCosmetics.badge)) ? (() => {
                      const rarityRank: Record<string, number> = { COMMON: 1, RARE: 2, EPIC: 3, LEGENDARY: 4 };
                      const itemRarity: Record<string, 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY'> = {
                        ARENA_SPARK: 'COMMON',
                        PLAYMAKER: 'COMMON',
                        TITLE_TACTICIAN: 'COMMON',
                        CLINICAL_FINISHER: 'RARE',
                        IRON_WALL: 'RARE',
                        TITLE_PLAYMAKER: 'RARE',
                        DERBY_KING: 'EPIC',
                        TITLE_DERBY_KING: 'EPIC',
                        TITLE_UNBEATEN: 'LEGENDARY',
                      };
                      const bRarity = equippedCosmetics.badge ? itemRarity[equippedCosmetics.badge] ?? 'COMMON' : 'COMMON';
                      const tRarity = equippedCosmetics.title ? itemRarity[equippedCosmetics.title] ?? 'COMMON' : 'COMMON';
                      const topRarity = rarityRank[tRarity] > rarityRank[bRarity] ? tRarity : bRarity;
                      const pillStyle =
                        topRarity === 'LEGENDARY'
                          ? {
                              color: '#fde68a',
                              background: 'linear-gradient(135deg, #2b1e08 0%, #0e0a04 100%)',
                              borderColor: 'rgba(246, 210, 114, 0.78)',
                              boxShadow: '0 0 12px rgba(246, 210, 114, 0.22)',
                            }
                          : topRarity === 'EPIC'
                            ? {
                                color: '#f6ce7a',
                                background: 'linear-gradient(135deg, #1f1708 0%, #0b0905 100%)',
                                borderColor: 'rgba(246, 206, 122, 0.62)',
                              }
                            : topRarity === 'RARE'
                              ? {
                                  color: '#e9d5a1',
                                  background: 'linear-gradient(135deg, #17140d 0%, #0b0a08 100%)',
                                  borderColor: 'rgba(217, 185, 119, 0.48)',
                                }
                              : {
                                  color: '#e5d8b8',
                                  background: 'rgba(17, 16, 12, 0.92)',
                                  borderColor: 'rgba(217, 185, 119, 0.34)',
                                };
                      const badgeLabel = cosmeticBadge(equippedCosmetics.badge);
                      const titleLabel = cosmeticTitle(equippedCosmetics.title);
                      return (
                        <Link
                          href="/experience"
                          style={pillStyle}
                          className="mt-1.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold no-underline shadow-sm"
                        >
                          {badgeLabel && equippedCosmetics.badge ? (
                            <span className="inline-flex items-center gap-1">
                              <StoreBadgeEmblem id={equippedCosmetics.badge} size={13} />
                              <span>{badgeLabel}</span>
                            </span>
                          ) : null}
                          {badgeLabel && titleLabel ? (
                            <span aria-hidden="true" className="opacity-50">·</span>
                          ) : null}
                          {titleLabel ? <span>{titleLabel}</span> : null}
                        </Link>
                      );
                    })() : null}
                  </div>
                </div>
                {isVisible("stats") ? (
                  <div className={`home-hero-career ${heroStyles.overview}`} aria-label="Overall career overview">
                    <Link href="/career" className={heroStyles.details}>
                      <div className={heroStyles.heading}>
                        <span>Overall career</span>
                        <span className={heroStyles.detailsLabel}>Full stats <span aria-hidden="true">→</span></span>
                      </div>
                      <dl className={heroStyles.metrics}>
                        <div><dt>Matches</dt><dd>{stats.matches}</dd></div>
                        <div><dt>Win rate</dt><dd>{stats.winRate}<small>%</small></dd></div>
                        <div><dt>Goals</dt><dd>{stats.goalsFor}</dd></div>
                        <div><dt>Achievements</dt><dd>{stats.achievements ?? 0}</dd></div>
                      </dl>
                      {stats.matches > 0 ? (
                        <div className={heroStyles.form}>
                          <span aria-label={`${stats.wins} wins, ${stats.draws} draws, ${stats.losses} losses`}>
                            <i className={heroStyles.win} aria-hidden="true" />{stats.wins}W{" "}
                            <i className={heroStyles.draw} aria-hidden="true" />{stats.draws}D{" "}
                            <i className={heroStyles.loss} aria-hidden="true" />{stats.losses}L
                          </span>
                          <span className={heroStyles.gd}>
                            GD {stats.goalDifference > 0 ? `+${stats.goalDifference}` : stats.goalDifference}
                          </span>
                        </div>
                      ) : null}
                    </Link>
                  </div>
                ) : null}
              </div>

              <div className="home-hero-action">
                {heroAction.jump ? (
                  <Link
                    href={heroAction.href}
                    className="theme-secondary-button inline-flex min-h-11 items-center justify-center rounded-[10px] border px-4 text-sm font-semibold"
                  >
                    {heroAction.label}
                  </Link>
                ) : (
                  <Link
                    href={heroAction.href}
                    className="theme-primary-button inline-flex min-h-11 items-center justify-center rounded-[10px] px-4 text-sm font-semibold"
                  >
                    {heroAction.label}
                  </Link>
                )}
              </div>
            </div>
          </section>

          {showNextMatch && nextFixture ? (
            <section id="dashboard-next-match" tabIndex={-1} aria-label="Match overview" className="scroll-mt-20">
              <div className={`fc-next-match-panel ${v4Styles.stadiumHero}`}>
                <div className={v4Styles.stadiumInner}>
                  <div className={v4Styles.heroTopRow}>
                    <h2 className={v4Styles.goldPill}>
                      {nextFixtureKind ? fixtureHeadings[nextFixtureKind] : "Next Match"}
                    </h2>
                    <span className={v4Styles.countdownPill}>
                      <span className={v4Styles.liveDot} aria-hidden="true" />
                      {nextFixtureKind === "LIVE"
                        ? liveProgressLabel(nextFixture.match)
                        : nextFixtureKind === "UPCOMING" || nextFixtureKind === "TODAY"
                          ? formatFixtureDayLabel(nextFixture.scheduledAt, nowMs)
                          : nextFixtureKind === "POSTPONED"
                            ? "Awaiting new date"
                            : nextFixtureKind === "UNSCHEDULED"
                              ? "Date pending"
                              : formatFixtureDateOnly(nextFixture.scheduledAt)}
                    </span>
                  </div>

                  <div className={v4Styles.matchupStage}>
                    <FixtureTeamButton
                      entry={nextFixture.home}
                      name={entryName(nextFixture.home)}
                      fixtureId={nextFixture.id}
                      side="HOME"
                      stacked
                      size="lg"
                    />
                    <div className={v4Styles.vsBadge} aria-hidden="true">VS</div>
                    <FixtureTeamButton
                      entry={nextFixture.away}
                      name={entryName(nextFixture.away)}
                      fixtureId={nextFixture.id}
                      side="AWAY"
                      stacked
                      size="lg"
                    />
                  </div>

                  <p className={v4Styles.heroMetaLine}>
                    {nextFixture.tournamentName} · {nextFixture.roundName} · {formatFixtureDateOnly(nextFixture.scheduledAt)}
                  </p>

                  <div className={v4Styles.heroActions}>
                    <Link href={nextMatchHref} className={`theme-primary-button ${v4Styles.heroPrimaryBtn}`}>
                      {nextFixtureKind === "LIVE" ? "Open Live Match →" : "View Match →"}
                    </Link>
                    <Link href="/fixtures" className={v4Styles.heroSecondaryBtn}>
                      All Fixtures
                    </Link>
                  </div>

                  {browsableFixtures.length > 1 ? (
                    <nav aria-label="Upcoming match navigation" className={v4Styles.heroCarousel}>
                      <button
                        type="button"
                        aria-label="Previous match"
                        disabled={fixtureIndex === 0}
                        onClick={() => {
                          const target = browsableFixtures[fixtureIndex - 1];
                          if (target) setSelectedFixture({ leagueId: target.leagueId, id: target.id });
                        }}
                        className={v4Styles.heroNavBtn}
                      >
                        ← Prev
                      </button>
                      <div className="flex items-center gap-2">
                        <span aria-live="polite" aria-atomic="true" className="text-xs font-semibold text-slate-300">
                          {fixtureIndex + 1} of {browsableFixtures.length}
                        </span>
                        <div className={v4Styles.carouselDots} aria-hidden="true">
                          {(() => {
                            const maxDots = 6;
                            const start = browsableFixtures.length > maxDots
                              ? Math.max(0, Math.min(fixtureIndex - 2, browsableFixtures.length - maxDots))
                              : 0;
                            return browsableFixtures.slice(start, start + maxDots).map((item, idx) => (
                              <span
                                key={item.id}
                                className={start + idx === fixtureIndex ? v4Styles.carouselDotActive : v4Styles.carouselDot}
                              />
                            ));
                          })()}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="Next match"
                        disabled={fixtureIndex === browsableFixtures.length - 1}
                        onClick={() => {
                          const target = browsableFixtures[fixtureIndex + 1];
                          if (target) setSelectedFixture({ leagueId: target.leagueId, id: target.id });
                        }}
                        className={v4Styles.heroNavBtn}
                      >
                        Next →
                      </button>
                    </nav>
                  ) : null}

                  {matchdayGuidance ? (
                    <div className={v4Styles.guidanceStrip} aria-label="Your matchday next action">
                      <h3 className={v4Styles.guidanceTitle}>{matchdayGuidance.heading}</h3>
                      <p className={v4Styles.guidanceBody}>{matchdayGuidance.description}</p>
                    </div>
                  ) : null}
                </div>
              </div>
            </section>
          ) : null}
        </div>

        {/* Official FC ARENA Owner Event Spotlight (renders nothing when no campaign is active) */}
        <EventCupPopup showHomeBanner />

        {/* 3. Feature Split: Active Competition + Champagne Silk Arena Fantasy */}
        {(showTournament && activeTournament) || user.features?.arenaFantasy === true ? (
          <section className={v4Styles.bentoPair} aria-label="Competitions and Fantasy">
            {showTournament && activeTournament ? (
              <div className={`fc-tournament-panel ${v4Styles.bentoCard}`}>
                <div className={v4Styles.cardEyebrow}>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span className={v4Styles.liveDot} aria-hidden="true" />
                    Cup
                  </span>
                  <FcStatusBadge label={activeTournament.status} tone="emerald" />
                </div>

                {openScopedTournaments.length > 1 ? (
                  <select
                    aria-label="Select active tournament"
                    value={activeTournament.id}
                    onChange={(event) =>
                      setSelectedTournament({
                        leagueId: selectedLeagueId,
                        id: event.target.value,
                      })
                    }
                    className="theme-field min-h-10 w-full rounded-xl border px-2.5 py-1.5 text-xs font-semibold"
                  >
                    {openScopedTournaments.map((tournament) => (
                      <option key={tournament.id} value={tournament.id}>
                        {tournament.name} · {tournament.status}
                      </option>
                    ))}
                  </select>
                ) : null}

                <div>
                  <h2 className={v4Styles.featureTitle}>{activeTournament.name}</h2>
                  <p className={`${v4Styles.mutedMeta} mt-0.5`}>
                    {(activeTournament.competitionFormat || activeTournament.format).replaceAll("_", " ")} · {activeTournament.approvedEntries}/{activeTournament.maxEntries}
                  </p>
                </div>

                <div className="theme-progress-track h-1.5 overflow-hidden rounded-full" aria-hidden="true">
                  <div className="theme-progress-bar h-full rounded-full" style={{ width: `${progress}%` }} />
                </div>

                <Link href={`/tournaments/${activeTournament.id}`} className={v4Styles.cardLink}>
                  Standings & Cup →
                </Link>
              </div>
            ) : null}

            {user.features?.arenaFantasy === true ? (
              <Link href={fantasySummary?.href ?? "/fantasy"} className={v4Styles.fantasyCard}>
                <div className={`${v4Styles.cardEyebrow} ${v4Styles.fantasyEyebrow}`}>
                  <span>{fantasySummary?.roundName ? `Arena Fantasy · ${fantasySummary.roundName}` : "Arena Fantasy"}</span>
                  <FcIcon name="sparkle" size={14} />
                </div>

                <div className={v4Styles.featureBody}>
                  <div className="min-w-0">
                    <div className={v4Styles.bigStat}>
                      {fantasySummary?.joined ? `${fantasyPoints(fantasySummary.pts)} PTS` : "Build XI"}
                    </div>
                    <p className="mt-1 truncate text-[11.5px] font-semibold opacity-75">
                      {fantasySummary?.contestName ?? "Official Free Contests"}
                    </p>
                  </div>
                  <svg width="38" height="38" viewBox="0 0 40 40" fill="none" aria-hidden="true" className="shrink-0">
                    <rect x="2" y="2" width="36" height="36" rx="10" fill="#e6f4ec" stroke="#8cc8a7" strokeWidth="1.2" />
                    <line x1="2" y1="20" x2="38" y2="20" stroke="#72b992" strokeWidth="1" />
                    <circle cx="20" cy="20" r="5.5" stroke="#72b992" strokeWidth="1" />
                    <circle cx="20" cy="11" r="2.2" fill="#15803d" />
                    <circle cx="12" cy="26" r="2.2" fill="#15803d" />
                    <circle cx="28" cy="26" r="2.2" fill="#15803d" />
                  </svg>
                </div>

                <span className={v4Styles.cardLink}>
                  {fantasySummary?.joined ? "Manage Squad →" : "Play Fantasy →"}
                </span>
              </Link>
            ) : null}
          </section>
        ) : null}

        {/* 4. Arena Store & FC Mobile Hub Tiles */}
        <ArenaHubCards />

        {/* 5. Animated Personal Honours Rank Showcase (Your Golden Boot + Your Golden Glove) */}
        <PersonalAwardRanks
          tournamentName={awardRanks?.tournamentName || activeTournament?.name || null}
          boot={awardRanks?.boot ?? null}
          glove={awardRanks?.glove ?? null}
          loading={awardsLoading}
        />

        {showTournament && activeTournament && (showRegistrationSummary || tournamentFixture) ? (
          <FcPanel className="p-4">
            {showRegistrationSummary ? <TournamentRegistrationSummary tournament={activeTournament} /> : null}
            {tournamentFixture ? (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-secondary-background)] p-3">
                <div className="min-w-0 text-xs font-semibold">
                  <span className="theme-muted">Tournament Next Fixture: </span>
                  <span className="theme-text">{entryName(tournamentFixture.home)} vs {entryName(tournamentFixture.away)}</span>
                </div>
                <Link href={`/tournaments/${activeTournament.id}/fixtures`} className={v4Styles.cardLink}>Open →</Link>
              </div>
            ) : null}
          </FcPanel>
        ) : null}

        {nextActions.length > 0 ? (
          <section aria-labelledby="dashboard-actions-title" className="fc-dashboard-queue theme-panel border">
            <h2 id="dashboard-actions-title" className="theme-text text-lg font-semibold">{"Your next steps"}</h2>
            <div className="fc-dashboard-queue-list">
              {nextActions.map((action) => (
                <Link key={action.id} href={action.href} className="fc-dashboard-queue-item focus-visible:outline-2">
                  <span>
                    <span className="block font-semibold">{action.label}</span>
                    <span className="theme-secondary-text block text-sm">{action.description}</span>
                  </span>
                  <FcIcon name="chevronRight" size={18} />
                </Link>
              ))}
            </div>
          </section>
        ) : null}

        {memberships.length > 1 && selectedMembership && (showLeague || showTournament) ? (
          <FcPanel className="theme-soft-accent border p-3.5 sm:p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <label
                  htmlFor="dashboard-league-context"
                  className="theme-text block text-xs font-semibold uppercase tracking-[0.12em]"
                >
                  Dashboard league context
                </label>
                <p className="theme-muted mt-0.5 text-xs">
                  Match and tournament cards use the selected League.
                </p>
              </div>
              <select
                id="dashboard-league-context"
                aria-label="Dashboard league context"
                value={selectedMembership.league.id}
                onChange={(event) => {
                  setSelectedLeagueId(event.target.value);
                  setSelectedFixture(null);
                }}
                className="theme-input min-h-11 w-full rounded-lg border px-3 text-sm font-semibold sm:w-auto sm:min-w-[240px]"
              >
                {memberships.map((membership) => (
                  <option key={membership.league.id} value={membership.league.id}>
                    {membership.league.name}
                  </option>
                ))}
              </select>
            </div>
          </FcPanel>
        ) : null}

        {showLeague && selectedMembership ? (
          <div className="home-competition-grid">
          <FcPanel className="fc-league-panel p-4 sm:p-5">
            <SectionTitle
              icon="league"
              title="My League"
              href="/leagues"
              linkLabel="All Leagues →"
            />

            <div className="mt-3 flex items-center gap-3">
              <FcCrest
                name={selectedMembership.league.name}
                imageUrl={leagueLogo}
                size="md"
              />

              <div className="min-w-0 flex-1">
                <h3 className="theme-text truncate text-lg font-semibold">
                  {selectedMembership.league.name}
                </h3>

                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="theme-warning-text font-mono text-xs font-semibold">
                    {selectedMembership.league.code}
                  </span>
                  <FcStatusBadge
                    label={selectedMembership.membershipType}
                    tone="cyan"
                  />
                </div>
              </div>
            </div>

            <dl className="home-league-facts">
              <div>
                <dt>Region</dt>
                <dd>{selectedMembership.league.region || "Global"}</dd>
              </div>
              <div>
                <dt>Members</dt>
                <dd>{selectedMembership.league.members}</dd>
              </div>
              <div>
                <dt>Role</dt>
                <dd>{selectedMembership.adminRole || "Player"}</dd>
              </div>
            </dl>

            <Link
              href={`/leagues/${selectedMembership.league.id}`}
              className="theme-secondary-button mt-3 flex min-h-11 w-full items-center justify-center rounded-lg border px-4 text-sm font-semibold transition"
            >
              Open League →
            </Link>
          </FcPanel>
          </div>
        ) : null}

        <PlayerOnboarding userId={user.id} profile={hasProfile} league={!!primaryMembership} registered={career.tournamentHistory.length > 0} primaryActionHref={heroAction.href} />

        {emptyUpdates.length ? <section aria-label="Competition updates">
          <FcPanel className="home-empty-overview">
            {emptyUpdates.map(update => <Link key={update.key} href={update.href} className="home-empty-row">
              <span className="home-empty-icon theme-tone-neutral"><FcIcon name={update.icon} size={18} /></span>
              <span className="home-empty-copy"><span className="theme-text home-empty-title">{update.title}</span><span className="theme-muted">{update.description}</span></span>
              {update.href !== heroAction.href ? <span className="theme-text-link home-empty-action">{update.action} →</span> : null}
            </Link>)}
          </FcPanel>
        </section> : null}

        {isVisible("quickActions") ? <div className="fc-quick-actions-panel">
          <SectionTitle icon="activity" title="Quick Actions" />

          <div className="home-core-actions mt-2 grid grid-cols-2 gap-2 lg:grid-cols-4">
            <FcQuickActionTile
              href="/leagues"
              icon="+"
              title={memberships.length ? "My Leagues" : "Leagues"}
              description={memberships.length ? "Open your leagues" : "Use invite code"}
              tone="cyan"
            />

            <FcQuickActionTile
              href={createTournamentHref}
              icon="◇"
              title={isLeagueAdmin ? "Create Tournament" : "Tournaments"}
              description={
                isLeagueAdmin
                  ? "Start a new competition"
                  : "Browse competitions"
              }
              tone="emerald"
            />

            <FcQuickActionTile
              href="/fixtures"
              icon="fixtures"
              title="View Fixtures"
              description="Check upcoming matches"
              tone="slate"
            />

            <FcQuickActionTile
              href={
                selectedMembership
                  ? `/leaderboards?league=${selectedMembership.league.id}`
                  : "/leaderboards"
              }
              icon="activity"
              title="Leaderboard"
              description="View League performance rankings"
              tone="cyan"
            />

          </div>
          <details className="home-more-tools">
            <summary className="theme-secondary-text">More tools <span aria-hidden="true">⌄</span></summary>
            <div className="home-more-tools-grid grid grid-cols-2 gap-2 lg:grid-cols-3">
            <FcQuickActionTile
              href="/profile"
              icon="◎"
              title="Update Profile"
              description="Edit your information"
              tone="amber"
            />
              <FcQuickActionTile href="/awards" icon="trophy" title="Awards" description="Player honours and awards" tone="amber" />
              <FcQuickActionTile href="/league-war" icon="war" title="League War" description="League versus league" tone="cyan" />
            </div>
          </details>
        </div> : null}
        {isVisible("activity") ? <FcPanel className="fc-activity-panel p-4 sm:p-5">
          <SectionTitle
            icon="history"
            title="Latest Activity"
            href="/career/matches"
            linkLabel="View all →"
          />

          {recentActivity.length > 0 ? (
            <div className="mt-2 divide-y divide-[var(--theme-border)]">
              {recentActivity.map((activity) => (
                <Link
                  key={activity.id}
                  href={`/matches/${activity.id}`}
                  className="flex min-h-11 flex-col gap-1.5 py-2.5 transition last:pb-0 hover:bg-white/[0.012] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border text-xs font-semibold ${
                        activity.outcome === "W"
                          ? "border-[#1FD18A]/20 bg-[#1FD18A]/[0.07] text-[#1FD18A]"
                          : activity.outcome === "D"
                            ? "border-[#F3B326]/20 bg-[#F3B326]/[0.07] text-[#F3B326]"
                            : "border-[#EF5350]/20 bg-[#EF5350]/[0.07] text-[#EF5350]"
                      }`}
                    >
                      {activity.outcome}
                    </span>

                    <div className="min-w-0">
                      <p className="theme-text truncate text-sm font-medium">
                        {activity.tournament.name}
                      </p>

                      <p className="theme-muted mt-1 truncate text-xs">
                        {activity.tournament.league.name}
                      </p>
                    </div>
                  </div>

                  <div className="sm:text-right">
                    <p className="theme-secondary-text text-sm font-semibold">
                      {activity.home.name}{" "}
                      <span className="theme-text">
                        {activity.home.score}-{activity.away.score}
                      </span>{" "}
                      {activity.away.name}
                    </p>

                    <p className="theme-muted mt-1 text-xs">
                      {new Date(activity.confirmedAt).toLocaleDateString()}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="home-activity-empty">
              <p className="theme-text text-sm font-semibold">No recent activity</p>
              <p className="theme-muted text-sm">Verified match results will appear here.</p>
            </div>
          )}
        </FcPanel> : null}
      </div>
    </AppShell>
  );
}
