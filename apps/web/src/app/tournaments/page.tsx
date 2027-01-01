"use client";
import { useActiveLeague } from '@/lib/active-league';
import { TournamentRegistrationSummary, type RegistrationSummaryData } from '@/components/tournaments/registration-summary';

import { ResumeWizard } from "@/components/tournaments/resume-wizard";
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { confirmNamedDeletion } from "@/components/fc/confirmation-provider";
import Link from "next/link";
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/app/app-shell";

import {
  competitionLabel,
  FcCrest,
  FcEmptyState,
  FcErrorState,
  FcLoadingScreen,
  FcNotice,
  FcStatusBadge,
} from "@/components/fc/fc-ui";

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
  getMyLeaguesCached,
} from "@/lib/auth-client";


import { FcFilterBar } from '@/components/fc/fc-filter-bar';
import { FcIcon, type FcIconName } from '@/components/fc/fc-icons';
import styles from './cup.module.css';

interface Membership {
  membershipType: "PRIMARY" | "SECONDARY";

  adminRole: "OWNER" | "ADMIN" | null;

  league: {
    id: string;
    name: string;
    code: string;
    logoUrl?: string | null;
  };
}

interface Tournament extends RegistrationSummaryData {
  id: string;
  name: string;
  code: string;
  description?: string | null;
  logoUrl?: string | null;
  mode: string;
  format: string;
  competitionFormat?: string;
  groupMode?: string;
  visibility?: string;
  registrationMode?: string;
  status: string;
  maxEntries: number;
  approvedEntries: number;
  startAt: string | null;
  endAt?: string | null;
  fixturesGeneratedAt?: string | null;
}

type Filter = "ACTIVE" | "UPCOMING" | "COMPLETED";

type CompetitionFormat =
  | "LEAGUE_ROUND_ROBIN"
  | "DOUBLE_ROUND_ROBIN"
  | "SINGLE_ELIMINATION"
  | "GROUP_STAGE_KNOCKOUT"
  | "ELITE_CUP"
  | "UCL_CUP";

function tournamentFilter(tournament: Tournament): Filter {
  if (["COMPLETED", "CANCELLED"].includes(tournament.status)) {
    return "COMPLETED";
  }

  if (
    tournament.status === "DRAFT" ||
    (tournament.startAt &&
      new Date(tournament.startAt).getTime() > Date.now() &&
      !["ACTIVE", "REGISTRATION_OPEN", "REGISTRATION_CLOSED"].includes(
        tournament.status,
      ))
  ) {
    return "UPCOMING";
  }

  return "ACTIVE";
}

function toneForStatus(status: string) {
  if (status === "COMPLETED") {
    return "emerald" as const;
  }

  if (status === "CANCELLED") {
    return "red" as const;
  }

  if (status.includes("REGISTRATION")) {
    return "cyan" as const;
  }

  if (status === "DRAFT") {
    return "amber" as const;
  }

  return "emerald" as const;
}

function visibilityBadge(visibility?: string): { label: string; tone: 'amber' | 'cyan' | 'emerald' | 'slate' } {
  if (visibility === 'PRIVATE') return { label: 'Private', tone: 'amber' };
  if (visibility === 'PUBLIC') return { label: 'Public', tone: 'emerald' };
  return { label: 'League', tone: 'cyan' };
}

function registrationBadge(mode?: string): { label: string; tone: 'amber' | 'cyan' | 'emerald' | 'slate' } | null {
  if (mode === 'OPEN') return { label: 'Open', tone: 'emerald' };
  if (mode === 'APPROVAL') return { label: 'Approval', tone: 'cyan' };
  if (mode === 'ADMIN_ONLY') return { label: 'Admin Only', tone: 'slate' };
  return null;
}

function TournamentsPageContent() {
  const searchParams = useSearchParams();
  const [user, setUser] = useState<CurrentUser | null>(null);

  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [selectedLeagueId, selectLeague] = useActiveLeague(user?.id, memberships, searchParams.get('leagueId'));
  const [record, setRecord] = useState<{ leagueId: string; tournaments: Tournament[] } | null>(null);
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'ALL' | 'SOLO' | 'DUO' | 'TEAM'>('ALL');
  const [visibilityFilter, setVisibilityFilter] = useState<'ALL' | 'PRIVATE' | 'LEAGUE' | 'PUBLIC'>('ALL');
  const [openOnly, setOpenOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'DEFAULT' | 'SPOTS' | 'NAME'>('DEFAULT');
  const [activeEventCup, setActiveEventCup] = useState<{ slug: string; name: string; status: string } | null>(null);
  const searchTerm = search.trim().toLowerCase();
  const tournaments = useMemo(() => record?.leagueId === selectedLeagueId ? record.tournaments : [], [record, selectedLeagueId]);
  const requestedView = searchParams.get('view');
  const filter: Filter = requestedView === 'UPCOMING' || requestedView === 'COMPLETED' ? requestedView : 'ACTIVE';
  const requestedFormat = searchParams.get('format');
  const formatFilter = ['LEAGUE_ROUND_ROBIN', 'DOUBLE_ROUND_ROBIN', 'SINGLE_ELIMINATION', 'GROUP_STAGE_KNOCKOUT', 'ELITE_CUP', 'UCL_CUP'].includes(requestedFormat ?? '') ? requestedFormat as CompetitionFormat : null;
  function choose(key: string, value: string | null) {
    if (key === 'leagueId' && value) selectLeague(value);
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value); else next.delete(key);
    window.history.replaceState(null, '', '/tournaments' + (next.size ? '?' + next : ''));
  }
  const setFilter = (value: Filter) => choose('view', value === 'ACTIVE' ? null : value);
  const setFormatFilter = (value: CompetitionFormat | null) => choose('format', value);

  const [loading, setLoading] = useState(true);

  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [deletingTournamentId, setDeletingTournamentId] = useState<
    string | null
  >(null);

  const initialLoad = useRecoverableLoad(async signal => {
      try {
        const [currentUser, leagues] = await Promise.all([
          getCurrentUser({ signal }),
          getMyLeaguesCached<Membership[]>(null, { signal }),
        ]);

        if (signal.aborted) return;
        setUser(currentUser);

        setMemberships(leagues);

      } finally {
        if (!signal.aborted) setLoading(false);
      }
  });

  const tournamentLoad = useRecoverableLoad(async signal => {
    if (!selectedLeagueId) return;
    if (record?.leagueId !== selectedLeagueId) setLoading(true);
    try {
      const response = await authenticatedRequest<{ data: { tournaments: Tournament[] } }>(`/leagues/${selectedLeagueId}/tournaments`, { signal });
      if (!signal.aborted) setRecord({ leagueId: selectedLeagueId, tournaments: response.data.tournaments });
    } finally { if (!signal.aborted) setLoading(false); }
  }, selectedLeagueId);

  useEffect(() => {
    const controller = new AbortController();
    void authenticatedRequest<{
      data: { campaign: { slug: string; name: string; status: string } | null };
    }>('/event-cup/active/me', { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        const c = res.data?.campaign;
        if (c && ['OPEN', 'LIVE'].includes(c.status)) {
          setActiveEventCup(c);
        } else {
          setActiveEventCup(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setActiveEventCup(null);
      });
    return () => controller.abort();
  }, []);

  const selectedMembership = useMemo(
    () =>
      memberships.find((item) => item.league.id === selectedLeagueId) ?? null,
    [memberships, selectedLeagueId],
  );

  const filtered = useMemo(
    () => {
      const list = tournaments.filter((tournament) => {
        if (tournamentFilter(tournament) !== filter) {
          return false;
        }

        if (formatFilter && (tournament.competitionFormat || tournament.format) !== formatFilter) {
          return false;
        }

        if (modeFilter !== 'ALL' && tournament.mode !== modeFilter) {
          return false;
        }

        if (visibilityFilter !== 'ALL' && (tournament.visibility || 'LEAGUE') !== visibilityFilter) {
          return false;
        }

        if (openOnly && tournament.status !== 'REGISTRATION_OPEN') {
          return false;
        }

        return !searchTerm || [tournament.name, tournament.code].some(value => value.toLowerCase().includes(searchTerm));
      });
      if (sortBy === 'NAME') {
        return [...list].sort((a, b) => a.name.localeCompare(b.name));
      }
      if (sortBy === 'SPOTS') {
        return [...list].sort((a, b) => (b.maxEntries - b.approvedEntries) - (a.maxEntries - a.approvedEntries));
      }
      return list;
    },
    [tournaments, filter, formatFilter, modeFilter, visibilityFilter, openOnly, sortBy, searchTerm],
  );

  const counts = useMemo(
    () => ({
      ACTIVE: tournaments.filter(
        (tournament) => tournamentFilter(tournament) === "ACTIVE",
      ).length,

      UPCOMING: tournaments.filter(
        (tournament) => tournamentFilter(tournament) === "UPCOMING",
      ).length,

      COMPLETED: tournaments.filter(
        (tournament) => tournamentFilter(tournament) === "COMPLETED",
      ).length,
    }),
    [tournaments],
  );

  async function deleteTournament(tournament: Tournament) {
    if (!(tournament.canManageSettings ?? Boolean(selectedMembership?.adminRole))) {
      return;
    }

    const confirmation = await confirmNamedDeletion('Tournament', tournament.name);

    if (confirmation === null) {
      return;
    }

    if (confirmation.trim() !== tournament.name.trim()) {
      setError("Tournament name confirmation does not match.");

      return;
    }

    setDeletingTournamentId(tournament.id);

    setError("");
    setMessage("");

    try {
      await authenticatedRequest(`/tournaments/${tournament.id}`, {
        method: "DELETE",

        body: JSON.stringify({
          confirmName: confirmation,
        }),
      });

      setRecord(current => current ? { ...current, tournaments: current.tournaments.filter(item => item.id !== tournament.id) } : current);
      setMessage(`“${tournament.name}” deleted.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to delete Tournament.",
      );
    } finally {
      setDeletingTournamentId(null);
    }
  }

  if (initialLoad.error) return <AppShell><FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} /></AppShell>;
  if (!user || (loading && memberships.length === 0)) {
    return <AppShell currentUser={user ?? undefined}><FcLoadingScreen label="Loading Tournaments..." embedded /></AppShell>;
  }

  const leagueId = selectedMembership?.league.id;
  const studioHref = '/tournaments/studio?leagueId=' + leagueId;
  const manageHref = '/leagues/' + leagueId + '/tournaments?create=1';
  const canCreate = Boolean(selectedMembership?.adminRole);
  const statusLabels = { ACTIVE: 'Live', UPCOMING: 'Upcoming', COMPLETED: 'Completed' };
  const stageLabel = statusLabels[filter];

  return (
    <AppShell currentUser={user} playerName={user.player?.identity?.inGameName} playerRole={selectedMembership?.adminRole || 'Player'}>
      <div className={styles.center}>
        <header className={styles.hero}>
          <div className={styles.heroBody}>
            <h1>Cup Center</h1>
            <p>Follow your league’s tournaments, draws and champions.</p>
            {canCreate && <Link className={styles.goldButton} href={studioHref}><FcIcon name="plus" /> Create tournament</Link>}
          </div>
          <div className={styles.heroTrophy} aria-hidden="true"><FcIcon name="trophy" /></div>
        </header>

        {activeEventCup ? (
          <Link
            href={`/event-cup?slug=${encodeURIComponent(activeEventCup.slug)}`}
            className="relative flex min-h-14 items-center gap-3 overflow-hidden rounded-2xl border border-[#D9B977]/45 px-3.5 py-2.5 text-sm shadow-md transition hover:border-[#D9B977]/80"
            style={{ backgroundColor: '#070C12', color: '#F3F6F5' }}
          >
            <img
              src="/brand/event-cup-crest-v1.webp"
              alt=""
              className="h-11 w-11 shrink-0 rounded-xl border border-[#D9B977]/45 object-cover"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] font-extrabold uppercase tracking-[0.12em]" style={{ color: '#D9B977' }}>
                Official Event · Free Entry
              </span>
              <span className="block truncate font-black" style={{ color: '#FFFFFF' }}>
                {activeEventCup.name}
              </span>
            </span>
            <span
              className="inline-flex min-h-9 shrink-0 items-center rounded-full px-3 text-[11px] font-extrabold"
              style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
            >
              Open →
            </span>
          </Link>
        ) : null}

        <FcNotice>{message}</FcNotice>
        <FcNotice tone="error">{error}</FcNotice>
        {!selectedMembership ? (
          <FcEmptyState title="Join a league" description="Join or create a league to access its tournaments." actionLabel="Open leagues" actionHref="/leagues" />
        ) : (
          <>
            <div className={styles.leagueBar}>
              <FcCrest name={selectedMembership.league.name} imageUrl={selectedMembership.league.logoUrl} size="sm" />
              <label>
                <span>League</span>
                <select aria-label="Select tournament league" value={selectedLeagueId ?? ''} onChange={event => choose('leagueId', event.target.value)}>
                  {memberships.map(({ league }) => <option value={league.id} key={league.id}>{league.name}</option>)}
                </select>
              </label>
              <Link href={'/leagues/' + leagueId} aria-label="League overview"><FcIcon name="chevronRight" /></Link>
            </div>
            <div role="group" aria-label="Filter tournaments by status" className={styles.statusBar}>
              {(['ACTIVE', 'UPCOMING', 'COMPLETED'] as const).map(value => (
                <button key={value} type="button" onClick={() => setFilter(value)} aria-pressed={filter === value}>
                  {value === 'ACTIVE' && <span className={styles.liveDot} aria-hidden="true" />}
                  {statusLabels[value]} <strong>{counts[value]}</strong>
                </button>
              ))}
            </div>

            <section aria-labelledby="cup-stage">
              <div className={styles.sectionHead}>
                <h2 id="cup-stage">{stageLabel} tournaments</h2>
                {!searchTerm && filter !== 'COMPLETED' && !filtered.length && counts.COMPLETED > 0 && <button type="button" onClick={() => setFilter('COMPLETED')}>View completed</button>}
              </div>
              <FcFilterBar
                className="mb-3"
                search={{
                  value: search,
                  onChange: setSearch,
                  placeholder: 'Search by tournament name or code',
                  ariaLabel: 'Search tournaments',
                }}
                selects={[
                  {
                    id: 'tournament-format-filter',
                    label: 'Format',
                    value: formatFilter ?? 'ALL',
                    onChange: (value) => setFormatFilter(value === 'ALL' ? null : value as CompetitionFormat),
                    options: [
                      { value: 'ALL', label: 'All formats' },
                      { value: 'ELITE_CUP', label: 'Elite Cup' },
                      { value: 'UCL_CUP', label: 'UCL Cup' },
                      { value: 'LEAGUE_ROUND_ROBIN', label: 'League Round Robin' },
                      { value: 'DOUBLE_ROUND_ROBIN', label: 'Double Round Robin' },
                      { value: 'SINGLE_ELIMINATION', label: 'Single Elimination' },
                      { value: 'GROUP_STAGE_KNOCKOUT', label: 'Group Stage + Knockout' },
                    ],
                  },
                  {
                    id: 'tournament-visibility-filter',
                    label: 'Visibility',
                    value: visibilityFilter,
                    onChange: (value) => setVisibilityFilter(value as 'ALL' | 'PRIVATE' | 'LEAGUE' | 'PUBLIC'),
                    options: [
                      { value: 'ALL', label: 'All access' },
                      { value: 'PRIVATE', label: 'Private' },
                      { value: 'LEAGUE', label: 'League' },
                      { value: 'PUBLIC', label: 'Public' },
                    ],
                  },
                ]}
                sort={{
                  label: 'Sort',
                  value: sortBy,
                  onChange: (value) => setSortBy(value as 'DEFAULT' | 'SPOTS' | 'NAME'),
                  options: [
                    { value: 'DEFAULT', label: 'Recommended' },
                    { value: 'SPOTS', label: 'Most spots open' },
                    { value: 'NAME', label: 'Name (A-Z)' },
                  ],
                }}
                chips={{
                  ariaLabel: 'Filter tournaments by mode',
                  value: modeFilter,
                  onChange: (value) => setModeFilter(value as 'ALL' | 'SOLO' | 'DUO' | 'TEAM'),
                  items: [
                    { value: 'ALL', label: 'All modes' },
                    { value: 'SOLO', label: 'Solo' },
                    { value: 'DUO', label: 'Duo' },
                    { value: 'TEAM', label: 'Team' },
                  ],
                }}
                actions={
                  <button
                    type="button"
                    aria-pressed={openOnly}
                    onClick={() => setOpenOnly((prev) => !prev)}
                    className={`min-h-10 rounded-xl border px-3 text-xs font-semibold ${openOnly ? 'theme-primary-button' : 'theme-secondary-button'}`}
                  >
                    Open reg only
                  </button>
                }
                hasActiveFilters={Boolean(searchTerm) || Boolean(formatFilter) || modeFilter !== 'ALL' || visibilityFilter !== 'ALL' || openOnly || sortBy !== 'DEFAULT'}
                onReset={() => {
                  setSearch('');
                  setFormatFilter(null);
                  setModeFilter('ALL');
                  setVisibilityFilter('ALL');
                  setOpenOnly(false);
                  setSortBy('DEFAULT');
                }}
                resultSummary={!loading && !tournamentLoad.error && record?.leagueId === leagueId ? `${filtered.length} ${stageLabel.toLowerCase()} ${filtered.length === 1 ? 'tournament' : 'tournaments'} shown` : undefined}
              />
              {tournamentLoad.error ? <FcErrorState message={tournamentLoad.error} onRetry={tournamentLoad.retry} /> : loading || record?.leagueId !== leagueId ? (
                <div className={styles.skeleton} role="status"><span className="sr-only">Loading tournaments</span></div>
              ) : filtered.length ? (
                <div className={styles.tournamentList} key={filter + (formatFilter ?? '')}>
                  {filtered.map((tournament, index) => (
                    <article key={tournament.id} className={index === 0 ? styles.feature : styles.tournamentRow}>
                      <Link href={'/tournaments/' + tournament.id} className={styles.tournamentLink}>
                        <FcCrest name={tournament.name} imageUrl={tournament.logoUrl} size="lg" />
                        <div className={styles.tournamentMeta}>
                          <p>{competitionLabel(tournament.competitionFormat || tournament.format)} · {competitionLabel(tournament.mode)}</p>
                          <h3>{tournament.name}</h3>
                          <p>{tournament.approvedEntries}/{tournament.maxEntries} approved · {tournament.startAt ? new Date(tournament.startAt).toLocaleDateString('en-GB') : 'Date to be set'}</p>
                          {['REGISTRATION_OPEN', 'REGISTRATION_CLOSED'].includes(tournament.status) &&
                           Number.isFinite(tournament.approvedEntries) && tournament.approvedEntries >= 0 &&
                           Number.isFinite(tournament.maxEntries) && tournament.maxEntries > 0 ? (
                            <progress aria-label={`${tournament.name}: ${tournament.approvedEntries} approved of ${tournament.maxEntries} entry limit`}
                              value={Math.min(tournament.approvedEntries, tournament.maxEntries)} max={tournament.maxEntries}
                              className={styles.capacityProgress} />
                          ) : null}
                        </div>
                        <FcIcon name="chevronRight" />
                      </Link>
                      <div className={styles.cardActions}>
                        <FcStatusBadge label={competitionLabel(tournament.status)} tone={toneForStatus(tournament.status)} />
                        <FcStatusBadge
                          label={visibilityBadge(tournament.visibility).label}
                          tone={visibilityBadge(tournament.visibility).tone}
                        />
                        {registrationBadge(tournament.registrationMode) ? (
                          <FcStatusBadge
                            label={registrationBadge(tournament.registrationMode)!.label}
                            tone={registrationBadge(tournament.registrationMode)!.tone}
                          />
                        ) : null}
                        {tournament.status === 'DRAFT' && (tournament.canManageSettings ?? canCreate) && (
                          <Link href={studioHref + '&draft=' + tournament.id}>Resume draft</Link>
                        )}
                        {tournament.status === 'COMPLETED' && <Link href={'/tournaments/' + tournament.id + '/summary'}>View summary</Link>}
                        <details>
                          <summary>Details</summary>
                          <TournamentRegistrationSummary tournament={tournament} />
                          {tournament.status === 'DRAFT' && (tournament.canManageSettings ?? canCreate) && <ResumeWizard tournamentId={tournament.id} />}
                          {(tournament.canManageSettings ?? canCreate) && <button className={styles.danger} type="button" disabled={deletingTournamentId === tournament.id} onClick={() => void deleteTournament(tournament)}>Delete tournament</button>}
                        </details>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className={styles.empty} key={filter + (formatFilter ?? '')}>
                  <span aria-hidden="true"><FcIcon name="trophy" /></span>
                  <div role={searchTerm ? 'status' : undefined}>
                    <h3>{searchTerm ? 'No matching tournaments' : `No ${stageLabel.toLowerCase()} tournaments`}</h3>
                    <p>{searchTerm ? 'Try another name or tournament code.' : formatFilter ? 'Clear the format filter to see more tournaments.' : filter === 'ACTIVE' ? 'Live tournaments will appear here once they start.' : 'This league has no tournaments in this view.'}</p>
                  </div>
                </div>
              )}
            </section>

            {canCreate && (
              <section aria-labelledby="cup-create">
                <div className={styles.sectionHead}><h2 id="cup-create">Start a tournament</h2></div>
                <div className={styles.modeGrid}>
                  {([
                    ['SOLO', 'Solo', '1 player', 'profile'],
                    ['DUO', 'Duo', '2 players', 'team'],
                    ['TEAM', 'Team', '3–11 players', 'football'],
                  ] satisfies [string, string, string, FcIconName][]).map(([value, label, description, icon]) => (
                    <Link href={studioHref + '&mode=' + value} key={value}>
                      <FcIcon name={icon} /><strong>{label}</strong><span>{description}</span>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            <section aria-labelledby="cup-library">
              <div className={styles.sectionHead}><h2 id="cup-library">Competition library</h2></div>
              <div className={styles.library}>
                <button type="button" aria-pressed={formatFilter === 'ELITE_CUP'} onClick={() => setFormatFilter(formatFilter === 'ELITE_CUP' ? null : 'ELITE_CUP')}><FcIcon name="trophy" /> Elite Cup</button>
                <button type="button" aria-pressed={formatFilter === 'UCL_CUP'} onClick={() => setFormatFilter(formatFilter === 'UCL_CUP' ? null : 'UCL_CUP')}><FcIcon name="football" /> UCL Cup</button>
                {canCreate && <Link href={manageHref}><FcIcon name="fixtures" /> Templates</Link>}
                <Link href="/tournaments/history"><FcIcon name="history" /> History</Link>
              </div>
              <details className={styles.formatList}>
                <summary>More competition formats</summary>
                <div className={styles.library}>
                  {(['LEAGUE_ROUND_ROBIN', 'DOUBLE_ROUND_ROBIN', 'SINGLE_ELIMINATION', 'GROUP_STAGE_KNOCKOUT'] as const).map(format => (
                    <button key={format} type="button" aria-pressed={formatFilter === format} onClick={() => setFormatFilter(formatFilter === format ? null : format)}>{competitionLabel(format)}</button>
                  ))}
                </div>
              </details>
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function TournamentsPage() {
  return (
    <Suspense fallback={<FcLoadingScreen label="Loading Tournaments..." />}>
      <TournamentsPageContent />
    </Suspense>
  );
}
