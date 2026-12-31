'use client';
import { useRouteLeague } from '@/lib/active-league';
import { TournamentRegistrationSummary, type RegistrationSummaryData } from '@/components/tournaments/registration-summary';

import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { confirmNamedDeletion } from '@/components/fc/confirmation-provider';
import { FcNotice } from '@/components/fc/fc-ui';

import Link from 'next/link';
import {
  useParams,
  useRouter,
  useSearchParams,
} from 'next/navigation';
import type {
  FormEvent,
} from 'react';
import {
  Suspense,
  useEffect,
  useState,
} from 'react';

import {
  AppShell,
} from '@/components/app/app-shell';

import {
  competitionLabel,
  FcCrest,
  FcEmptyState,
  FcLoadingScreen,
  FcErrorState,
  FcPageHeader,
  FcPanel,
  FcSectionHeading,
  FcStatusBadge,
} from '@/components/fc/fc-ui';

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from '@/lib/auth-client';


type TournamentMode =
  | 'SOLO'
  | 'DUO'
  | 'TEAM';

type CompetitionFormat =
  | 'LEAGUE_ROUND_ROBIN'
  | 'DOUBLE_ROUND_ROBIN'
  | 'SINGLE_ELIMINATION'
  | 'GROUP_STAGE_KNOCKOUT'
  | 'ELITE_CUP'
  | 'UCL_CUP';


interface LeagueInfo {
  id: string;
  name: string;
  code: string;

  adminRole:
    | 'OWNER'
    | 'ADMIN'
    | null;
}


interface Tournament extends RegistrationSummaryData {
  id: string;
  name: string;
  code: string;
  description: string | null;
  logoUrl?: string | null;
  mode: TournamentMode;
  format: string;
  competitionFormat?: string;
  status: string;
  teamSize: number;
  maxEntries: number;
  approvedEntries: number;
  startAt: string | null;
}

interface TournamentTemplate {
  id: string;
  name: string;
  description: string | null;
}


function LeagueTournamentsPageContent() {
  const params =
    useParams<{
      leagueId:
        string;
    }>();

  const router =
    useRouter();

  const searchParams =
    useSearchParams();

  const leagueId =
    params.leagueId;

  const [
    user,
    setUser,
  ] =
    useState<CurrentUser | null>(
      null,
    );

  const [
    league,
    setLeague,
  ] =
    useState<LeagueInfo | null>(
      null,
    );

  const [
    tournaments,
    setTournaments,
  ] =
    useState<Tournament[]>(
      [],
    );

  const [
    templates,
    setTemplates,
  ] = useState<TournamentTemplate[]>([]);

  const [
    templateId,
    setTemplateId,
  ] = useState('');

  const [
    mode,
    setMode,
  ] =
    useState<TournamentMode>(
      'SOLO',
    );


  const [
    competitionFormat,
    setCompetitionFormat,
  ] =
    useState<CompetitionFormat>(
      'LEAGUE_ROUND_ROBIN',
    );

  const [entryCount, setEntryCount] = useState('16');

  const [
    showCreate,
    setShowCreate,
  ] =
    useState(false);

  const [
    busy,
    setBusy,
  ] =
    useState(false);

  const [
    error,
    setError,
  ] =
    useState('');


  const [
    deletingTournamentId,
    setDeletingTournamentId,
  ] =
    useState<string | null>(
      null,
    );

  const [cloningTournamentId, setCloningTournamentId] = useState<string | null>(null);


  async function loadTournaments() {
    const result =
      await authenticatedRequest<{
        success: true;

        data: {
          tournaments:
            Tournament[];
        };

        error: null;
      }>(
        `/leagues/${leagueId}/tournaments`,
      );

    setTournaments(
      result.data.tournaments,
    );
  }


  useRouteLeague(user?.id, league?.id === leagueId ? league.id : null);

  const initialLoad = useRecoverableLoad(async signal => {
    const [current, leagueResult, competitions] = await Promise.all([
      getCurrentUser({ signal }),
      authenticatedRequest<{ data: { league: LeagueInfo } }>(`/leagues/${leagueId}`, { signal }),
      authenticatedRequest<{ data: { tournaments: Tournament[] } }>(`/leagues/${leagueId}/tournaments`, { signal }),
    ]);
    if (signal.aborted) return;
    setUser(current); setLeague(leagueResult.data.league); setTournaments(competitions.data.tournaments);
    if (leagueResult.data.league.adminRole) {
      const saved = await authenticatedRequest<{ data: { templates: TournamentTemplate[] } }>(`/leagues/${leagueId}/tournament-templates`, { signal }).catch(() => null);
      if (!signal.aborted && saved) setTemplates(saved.data.templates);
    }
  }, leagueId);

  useEffect(() => {
    const requestedFormat =
      searchParams.get(
        'format',
      );

    if (
      requestedFormat ===
        'LEAGUE_ROUND_ROBIN' ||
      requestedFormat ===
        'DOUBLE_ROUND_ROBIN' ||
      requestedFormat ===
        'SINGLE_ELIMINATION' ||
      requestedFormat ===
        'GROUP_STAGE_KNOCKOUT' ||
      requestedFormat ===
        'ELITE_CUP'
      || requestedFormat ===
        'UCL_CUP'
    ) {
      setCompetitionFormat(
        requestedFormat,
      );
      setEntryCount(requestedFormat === 'UCL_CUP' ? '36' : '16');
    }

    if (
      searchParams.get(
        'create',
      ) ===
      '1'
    ) {
      setShowCreate(
        true,
      );
    }
  }, [
    searchParams,
  ]);


  async function createTournament(
    event:
      FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    setBusy(
      true,
    );

    setError(
      '',
    );

    const form =
      new FormData(
        event.currentTarget,
      );

    try {
      const tournamentName = String(form.get('name') ?? '');
      const result =
        await authenticatedRequest<{
          success: true;

          data: {
            message:
              string;

            tournament: {
              id: string;
              code: string;
            };
          };

          error: null;
        }>(
          templateId
            ? `/tournament-templates/${templateId}/create-tournament`
            : `/leagues/${leagueId}/tournaments`,
          {
            method:
              'POST',

            body:
              JSON.stringify(templateId ? {
                name: tournamentName,
              } : {
                name: tournamentName,

                mode,

                competitionFormat,

                groupMode:
                  ['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)
                    ? 'SINGLE_GROUP'
                    : competitionFormat ===
                      'GROUP_STAGE_KNOCKOUT'
                      ? 'MULTIPLE_GROUPS'
                      : 'SINGLE_GROUP',

                legType:
                  ['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)
                    ? 'SINGLE_LEG'
                    : competitionFormat ===
                      'DOUBLE_ROUND_ROBIN'
                      ? 'HOME_AWAY'
                      : 'SINGLE_LEG',

                fixtureMode:
                  'AUTOMATIC',

                registrationMode:
                  competitionFormat === 'ELITE_CUP'
                    ? 'ADMIN_ONLY'
                    : 'APPROVAL',

                maxEntries:
                  Number(
                    form.get(
                      'maxEntries',
                    ),
                  ),

                ...(mode ===
                'TEAM'
                  ? {
                      teamSize:
                        Number(
                          form.get(
                            'teamSize',
                          ),
                        ),
                    }
                  : {}),
              }),
          },
        );

      router.push(
        `/tournaments/${result.data.tournament.id}/wizard/setup`,
      );
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to create Tournament.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  async function deleteTournament(
    tournament:
      Tournament,
  ) {
    if (
      !isAdmin
    ) {
      return;
    }

    const confirmation = await confirmNamedDeletion('Tournament', tournament.name);

    if (
      confirmation ===
      null
    ) {
      return;
    }

    if (
      confirmation.trim() !==
      tournament.name.trim()
    ) {
      setError(
        'Tournament name confirmation does not match.',
      );

      return;
    }

    setDeletingTournamentId(
      tournament.id,
    );

    setError(
      '',
    );

    try {
      await authenticatedRequest(
        `/tournaments/${tournament.id}`,
        {
          method:
            'DELETE',

          body:
            JSON.stringify({
              confirmName:
                confirmation,
            }),
        },
      );

      await loadTournaments();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to delete Tournament.',
      );
    } finally {
      setDeletingTournamentId(
        null,
      );
    }
  }

  async function cloneTournament(tournament: Tournament) {
    if (!isAdmin) return;
    const name = window.prompt('Name for the cloned tournament', `${tournament.name} Copy`);
    if (!name?.trim()) return;
    setCloningTournamentId(tournament.id);
    setError('');
    try {
      const result = await authenticatedRequest<{ data: { tournament: { id: string } } }>(
        `/tournaments/${tournament.id}/clone`,
        { method: 'POST', body: JSON.stringify({ name: name.trim() }) },
      );
      router.push(`/tournaments/${result.data.tournament.id}/wizard/setup`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clone Tournament.');
    } finally {
      setCloningTournamentId(null);
    }
  }


  const isAdmin =
    Boolean(
      league?.adminRole,
    );

  const previewEntries = Number(entryCount);
  const validPreviewEntries = Number.isInteger(previewEntries) && previewEntries >= 2 && previewEntries <= 128;
  const estimatedFixtureCount = validPreviewEntries
    ? competitionFormat === 'LEAGUE_ROUND_ROBIN'
      ? previewEntries * (previewEntries - 1) / 2
      : competitionFormat === 'DOUBLE_ROUND_ROBIN'
        ? previewEntries * (previewEntries - 1)
        : competitionFormat === 'SINGLE_ELIMINATION'
          ? previewEntries - 1
          : null
    : null;


  if (initialLoad.error) return <AppShell currentUser={user ?? undefined}><FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} /></AppShell>;
  if (!user || !league || league.id !== leagueId) {
    return (
      <FcLoadingScreen
        label="Loading League Tournaments..."
      />
    );
  }


  return (
    <AppShell
      playerName={
        user.player
          ?.identity
          ?.inGameName
      }
    >
      <div className="space-y-7">
        <Link
          href={
            `/leagues/${leagueId}`
          }
          className="inline-flex text-sm font-black text-[var(--theme-text-secondary)] transition hover:text-sky-700 dark:hover:text-[#7dd3fc]"
        >
          ← Back to League
        </Link>


        <FcPageHeader
          eyebrow={
            league.name
          }
          title="Tournaments"
          subtitle="Tournament creation now starts with a lightweight draft, then continues through the full step-by-step FC ARENA wizard."
          action={
            isAdmin ? (
              <button
                type="button"
                onClick={() =>
                  setShowCreate(
                    (
                      value,
                    ) =>
                      !value,
                  )
                }
                className="theme-primary-button min-h-11 rounded-xl px-5 py-3 text-sm font-black"
              >
                + New Tournament
              </button>
            ) : null
          }
        />


        <FcNotice tone="error">{error}</FcNotice>


        {(showCreate || (isAdmin && tournaments.length === 0)) &&
        isAdmin ? (
          <FcPanel className="overflow-hidden">
            <div className="border-b border-[var(--theme-border)] bg-[linear-gradient(120deg,rgba(14,165,233,0.10),transparent_60%)] p-5 sm:p-6">
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-sky-700 dark:text-[#7dd3fc]">
                Start Draft
              </p>

              <h2 className="mt-2 text-2xl font-black">
                Create Tournament
              </h2>

              <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                Choose the competition structure, create the draft, then continue through Teams, Groups when required, Fixture Settings, Preview, Qualification and Review.
              </p>
            </div>


            <form
              onSubmit={
                createTournament
              }
              className="grid gap-5 p-5 sm:p-6"
            >
              <div className="grid gap-4 md:grid-cols-2">
                <label className="grid gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                    Tournament Name
                  </span>

                  <input
                    name="name"
                    required
                    minLength={
                      3
                    }
                    placeholder="Indian State Championship"
                    className="theme-input rounded-xl border px-4 py-3 outline-none focus:border-sky-500/60"
                  />
                </label>


                <label className="grid gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                    Number of Entries
                  </span>

                  <input
                    name="maxEntries"
                    type="number"
                    min="2"
                    max="128"
                    value={entryCount}
                    onChange={(event) => setEntryCount(event.target.value)}
                    required
                    className="theme-input rounded-xl border px-4 py-3 outline-none focus:border-sky-500/60"
                  />
                </label>

                {templates.length ? (
                  <label className="grid gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                      Start from Template
                    </span>
                    <select value={templateId} onChange={(event) => setTemplateId(event.target.value)} className="theme-input rounded-xl border px-4 py-3">
                      <option value="">Use competition settings below</option>
                      {templates.map((template) => (
                        <option key={template.id} value={template.id}>{template.name}</option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>


              <div>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <p className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                    Competition Format
                  </p>

                  <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300">
                    Ready
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
                  {([
                    [
                      'LEAGUE_ROUND_ROBIN',
                      'League / Round Robin',
                      'Every team meets every opponent once.',
                    ],
                    [
                      'DOUBLE_ROUND_ROBIN',
                      'Double Round Robin',
                      'Home and away reverse legs.',
                    ],
                    [
                      'SINGLE_ELIMINATION',
                      'Knockout',
                      'Single-elimination bracket.',
                    ],
                    [
                      'GROUP_STAGE_KNOCKOUT',
                      'Group + Knockout',
                      'Groups, qualifiers and playoffs.',
                    ],
                    [
                      'ELITE_CUP',
                      'Elite Cup',
                      'Admin-managed teams, dynamic league phase and playoffs.',
                    ],
                    [
                      'UCL_CUP',
                      'UCL Cup',
                      '36-team league phase, seeded two-leg knockout ties and a single final. Smaller fields use adapted qualification.',
                    ],
                  ] as Array<
                    [
                      CompetitionFormat,
                      string,
                      string,
                    ]
                  >).map(
                    ([
                      value,
                      label,
                      description,
                    ]) => (
                      <button
                        key={
                          value
                        }
                        type="button"
                        onClick={() => {
                          setCompetitionFormat(value);
                          setEntryCount(value === 'UCL_CUP' ? '36' : '16');
                        }}
                        aria-pressed={competitionFormat === value}
                        className={`rounded-2xl border p-4 text-left transition duration-200 ${
                          competitionFormat ===
                          value
                            ? 'border-sky-500/50 bg-sky-500/12'
                            : 'border-[var(--theme-border)] bg-[var(--theme-elevated)] hover:border-sky-500/35'
                        }`}
                      >
                        <p className="font-black">
                          {
                            label
                          }
                        </p>

                        <p className="mt-2 text-xs leading-5 theme-muted">
                          {
                            description
                          }
                        </p>
                      </button>
                    ),
                  )}
                </div>

                <section aria-live="polite" aria-label="Quick tournament estimate" className="mt-4 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-primary-soft)] p-4">
                  <p className="theme-text text-sm font-bold">Quick format preview</p>
                  <p className="theme-secondary-text mt-1 text-sm leading-6">
                    {templateId
                      ? 'A saved template is selected. Its settings will apply when you create the draft.'
                      : !validPreviewEntries
                        ? 'Choose between 2 and 128 entries to see an estimate.'
                        : estimatedFixtureCount === null
                          ? `${previewEntries} entries. Groups, qualifications and total matches will be calculated in the builder.`
                          : `${previewEntries} entries · ${estimatedFixtureCount} ${competitionFormat === 'SINGLE_ELIMINATION' ? 'elimination matches' : 'league matches'} (estimate; the builder confirms final fixtures).`}
                  </p>
                </section>
                <p className="theme-secondary-text mt-3 text-xs">
                  Selected: <span className="theme-text font-semibold">{competitionLabel(competitionFormat)}</span>. You can fine-tune it on Setup.
                </p>
              </div>


              <div>
                <p className="mb-3 text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                  Participation Type
                </p>

                <div className="grid gap-3 sm:grid-cols-3">
                  {([
                    'SOLO',
                    'DUO',
                    'TEAM',
                  ] as TournamentMode[]).map(
                    (
                      value,
                    ) => (
                      <button
                        key={
                          value
                        }
                        type="button"
                        onClick={() =>
                          setMode(
                            value,
                          )
                        }
                        className={`rounded-2xl border p-4 text-left transition ${
                          mode ===
                          value
                            ? 'border-sky-500/50 bg-sky-500/12'
                            : 'border-[var(--theme-border)] bg-[var(--theme-elevated)] hover:border-sky-500/35'
                        }`}
                      >
                        <p className="font-black">
                          {
                            value
                          }
                        </p>

                        <p className="mt-1 text-xs theme-muted">
                          {value ===
                          'SOLO'
                            ? 'One player per entry'
                            : value ===
                                'DUO'
                              ? 'Two players per entry'
                              : 'Custom team size'}
                        </p>
                      </button>
                    ),
                  )}
                </div>
              </div>


              {mode ===
              'TEAM' ? (
                <label className="grid max-w-sm gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                    Players Per Team
                  </span>

                  <input
                    name="teamSize"
                    type="number"
                    min="3"
                    max="11"
                    defaultValue="4"
                    required
                    className="theme-input rounded-xl border px-4 py-3 outline-none focus:border-sky-500/60"
                  />
                </label>
              ) : null}


              <div className="flex flex-col gap-3 border-t border-[var(--theme-border)] pt-5 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs leading-5 theme-muted">
                  Next: Setup → Teams → Groups when required → Fixture Settings → Preview → Qualification when required → Review.
                </p>

                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setShowCreate(
                        false,
                      )
                    }
                    className="theme-secondary-button min-h-11 rounded-xl border px-4 py-3 text-sm font-black"
                  >
                    Cancel
                  </button>

                  <button
                    disabled={
                      busy
                    }
                    className="theme-primary-button min-h-11 rounded-xl px-5 py-3 text-sm font-black disabled:opacity-50"
                  >
                    {busy
                      ? 'Creating...'
                      : 'Create Draft & Continue →'}
                  </button>
                </div>
              </div>
            </form>
          </FcPanel>
        ) : null}


        <section>
          <FcSectionHeading
            eyebrow="Competition List"
            title="League Tournaments"
            action={
              <span className="text-xs font-black theme-muted">
                {
                  tournaments.length
                }{' '}
                tournament
                {tournaments.length ===
                1
                  ? ''
                  : 's'}
              </span>
            }
          />


          {tournaments.length ===
          0 ? (
            <div className="mt-4">
              <FcEmptyState
                title="No tournaments created yet"
                description={
                  isAdmin
                    ? 'Start a Tournament draft and configure the complete competition through the wizard.'
                    : 'League admins have not published any Tournament yet.'
                }
                actionLabel={
                  isAdmin
                    ? undefined
                    : 'Back to League'
                }
                actionHref={
                  isAdmin
                    ? undefined
                    : `/leagues/${leagueId}`
                }
              />
            </div>
          ) : (
            <div className="mt-4 grid gap-4 xl:grid-cols-2">
              {tournaments.map(
                (
                  tournament,
                ) => (
                  <FcPanel
                    key={
                      tournament.id
                    }
                    className="overflow-hidden transition hover:border-sky-400/25"
                  >
                    <div className="border-b border-[var(--theme-border)] bg-[linear-gradient(120deg,rgba(14,165,233,0.08),transparent_60%)] p-5">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-center gap-4">
                          <FcCrest
                            name={
                              tournament.name
                            }
                            imageUrl={
                              tournament.logoUrl
                            }
                          />

                          <div>
                            <p className="font-mono text-[10px] font-bold text-sky-700 dark:text-[#7dd3fc]">
                              {
                                tournament.code
                              }
                            </p>

                            <h3 className="mt-1 text-xl font-black">
                              {
                                tournament.name
                              }
                            </h3>
                          </div>
                        </div>

                        <FcStatusBadge
                          label={
                            tournament.status
                          }
                          tone={
                            tournament.status ===
                            'COMPLETED'
                              ? 'emerald'
                              : tournament.status ===
                                  'DRAFT'
                                ? 'amber'
                                : 'cyan'
                          }
                        />
                      </div>
                    </div>


                    <div className="p-5">
                      <div className="grid grid-cols-3 gap-2">
                        <div className="rounded-xl border border-[var(--theme-border)]/70 bg-[var(--theme-elevated)] p-3">
                          <p className="text-[9px] uppercase tracking-wider theme-muted">
                            Format
                          </p>

                          <p className="mt-1 truncate text-xs font-black">
                            {
                              competitionLabel(
                                tournament.competitionFormat ||
                                tournament.format,
                              )
                            }
                          </p>
                        </div>

                        <div className="rounded-xl border border-[var(--theme-border)]/70 bg-[var(--theme-elevated)] p-3">
                          <p className="text-[9px] uppercase tracking-wider theme-muted">
                            Registered
                          </p>

                          <p className="mt-1 text-xs font-black">
                            {
                              tournament.registeredEntries ?? tournament.approvedEntries + (tournament.pendingEntries ?? 0)
                            }
                            /
                            {
                              tournament.maxEntries
                            }
                          </p>
                        </div>

                        <div className="rounded-xl border border-[var(--theme-border)]/70 bg-[var(--theme-elevated)] p-3">
                          <p className="text-[9px] uppercase tracking-wider theme-muted">
                            Start
                          </p>

                          <p className="mt-1 text-xs font-black">
                            {tournament.startAt
                              ? new Date(
                                  tournament.startAt,
                                ).toLocaleDateString()
                              : 'TBD'}
                          </p>
                        </div>
                      </div>


                      <div className="mt-4"><TournamentRegistrationSummary tournament={tournament} /></div>
                      <div className="mt-5 flex flex-wrap gap-2">
                        {tournament.status ===
                          'DRAFT' &&
                        isAdmin ? (
                          <Link
                            href={
                              `/tournaments/${tournament.id}/wizard/setup`
                            }
                            className="theme-primary-button inline-flex min-h-11 items-center rounded-xl px-4 py-3 text-sm font-black"
                          >
                            Continue Setup
                          </Link>
                        ) : (
                          <Link
                            href={
                              `/tournaments/${tournament.id}`
                            }
                            className="theme-primary-button inline-flex min-h-11 items-center rounded-xl px-4 py-3 text-sm font-black"
                          >
                            View Tournament
                          </Link>
                        )}

                        <Link
                          href={
                            `/tournaments/${tournament.id}/teams`
                          }
                          className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-4 py-3 text-sm font-black"
                        >
                          Manage Teams
                        </Link>

                        <Link
                          href={
                            `/tournaments/${tournament.id}/fixtures`
                          }
                          className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-4 py-3 text-sm font-black"
                        >
                          Fixtures
                        </Link>

                        {isAdmin ? (
                          <button
                            type="button"
                            disabled={cloningTournamentId === tournament.id}
                            onClick={() => void cloneTournament(tournament)}
                            className="min-h-11 rounded-xl border border-sky-500/35 bg-sky-500/[0.08] px-4 py-3 text-sm font-black text-sky-700 transition hover:bg-sky-500/[0.14] disabled:opacity-40 dark:border-sky-400/35 dark:text-[#7dd3fc]"
                          >
                            {cloningTournamentId === tournament.id ? 'Cloning...' : 'Clone Tournament'}
                          </button>
                        ) : null}

                        {(tournament.canManageSettings ?? isAdmin) ? (
                          <button
                            type="button"
                            disabled={
                              deletingTournamentId ===
                              tournament.id
                            }
                            onClick={() =>
                              void deleteTournament(
                                tournament,
                              )
                            }
                            className="min-h-11 rounded-xl border border-red-500/35 bg-red-500/[0.06] px-4 py-3 text-sm font-black text-red-700 transition hover:bg-red-500/[0.12] disabled:opacity-40 dark:border-red-400/30 dark:text-red-300"
                          >
                            {deletingTournamentId ===
                            tournament.id
                              ? 'Deleting...'
                              : 'Delete Tournament'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </FcPanel>
                ),
              )}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}

export default function LeagueTournamentsPage() {
  return (
    <Suspense fallback={<FcLoadingScreen label="Loading Tournaments..." />}>
      <LeagueTournamentsPageContent />
    </Suspense>
  );
}
