'use client';

/* eslint-disable react-hooks/exhaustive-deps -- Data-loading effects are intentionally keyed by resource identifiers; loader callback identity must not retrigger network work. */

import {
  useEffect,
  useMemo,
  useState,
} from 'react';

import {
  AdminNavigation,
} from '@/components/admin/admin-navigation';
import { confirmAction } from '@/components/fc/confirmation-provider';
import {
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';
import {
  SecondaryFeaturePage,
} from '@/components/fc/secondary-feature-page';
import {
  authenticatedRequest,
} from '@/lib/auth-client';

interface AdminLeague {
  adminRole:
    | 'OWNER'
    | 'ADMIN'
    | null;
  league: {
    id: string;
    name: string;
  };
}

interface AdminTournament {
  id: string;
  name: string;
  leagueId: string;
  mode: 'SOLO' | 'DUO' | 'TEAM';
  status: string;
}

interface Season {
  id: string;
  name: string;
  startAt: string;
  endAt: string;
  minimumMatches: number;
  maximumMatches: number;
  rankingLimit: number;
  status: string;
  eligibleLeagueIds:
    string[];
  eligibleTournamentIds?: string[];
  tournamentRequirements?: {
    SOLO?: number;
    DUO?: number;
    TEAM?: number;
  };
  scoringConfig:
    Record<string, number>;
  finalWinnerUserId:
    string | null;
  risingStarUserId:
    string | null;
  lockedAt: string | null;
}

function isoDate(
  value: string,
) {
  return new Date(
    value,
  )
    .toISOString()
    .slice(
      0,
      10,
    );
}

export default function AdminBallonPage() {
  const [
    seasons,
    setSeasons,
  ] =
    useState<Season[]>(
      [],
    );

  const [
    leagues,
    setLeagues,
  ] =
    useState<
      AdminLeague[]
    >([]);

  const [
    selectedLeagueIds,
    setSelectedLeagueIds,
  ] =
    useState<string[]>(
      [],
    );

  const [scopeMode, setScopeMode] = useState<'LEAGUE' | 'TOURNAMENT'>('LEAGUE');
  const [availableTournaments, setAvailableTournaments] = useState<AdminTournament[]>([]);
  const [selectedTournamentIds, setSelectedTournamentIds] = useState<string[]>([]);

  const [
    name,
    setName,
  ] =
    useState(
      'FC Arena Ballon Season 01',
    );

  const today =
    new Date();

  const defaultStart =
    today
      .toISOString()
      .slice(
        0,
        10,
      );

  const plusThree =
    new Date(
      today,
    );

  plusThree.setMonth(
    plusThree.getMonth() +
      3,
  );

  const [
    startAt,
    setStartAt,
  ] =
    useState(
      defaultStart,
    );

  const [
    endAt,
    setEndAt,
  ] =
    useState(
      plusThree
        .toISOString()
        .slice(
          0,
          10,
        ),
    );

  const [
    minimumMatches,
    setMinimumMatches,
  ] =
    useState('10');

  const [
    maximumMatches,
    setMaximumMatches,
  ] =
    useState('40');

  const [
    tournamentRequirements,
    setTournamentRequirements,
  ] = useState({
    SOLO: 0,
    DUO: 0,
    TEAM: 0,
  });

  function applyPeriodPreset(
    months: 1 | 2 | 3,
  ) {
    const start =
      new Date(
        startAt +
          'T00:00:00',
      );

    const end =
      new Date(
        start,
      );

    end.setMonth(
      end.getMonth() +
        months,
    );

    end.setDate(
      end.getDate() -
        1,
    );

    setEndAt(
      end
        .toISOString()
        .slice(
          0,
          10,
        ),
    );

  }

  const [
    rankingLimit,
    setRankingLimit,
  ] =
    useState<
      10 | 20 | 50
    >(20);

  const [
    busy,
    setBusy,
  ] =
    useState('');

  const [
    message,
    setMessage,
  ] =
    useState('');

  const [
    error,
    setError,
  ] =
    useState('');

  async function load() {
    const [
      leagueResponse,
      seasonResponse,
    ] =
      await Promise.all([
        authenticatedRequest<any>(
          '/leagues/my',
        ),
        authenticatedRequest<any>(
          '/admin/ballon/seasons',
        ),
      ]);

    const adminLeagues:
      AdminLeague[] =
      (
        leagueResponse
          .data
          .leagues ??
        []
      ).filter(
        (
          item:
            AdminLeague,
        ) =>
          Boolean(
            item.adminRole,
          ),
      );

    setLeagues(
      adminLeagues,
    );

    setSeasons(
      seasonResponse
        .data
        .seasons ??
        [],
    );

    if (
      selectedLeagueIds.length ===
        0 &&
      adminLeagues.length >
        0
    ) {
      setSelectedLeagueIds(
        [
          adminLeagues[0]
            .league.id,
        ],
      );
    }
  }

  useEffect(() => {
    void load().catch(
      (
        err,
      ) =>
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load Ballon admin.',
        ),
    );
  }, []);

  useEffect(() => {
    let active = true;
    if (selectedLeagueIds.length === 0) {
      setAvailableTournaments([]);
      return;
    }
    void Promise.all(
      selectedLeagueIds.map((leagueId) =>
        authenticatedRequest<any>(`/leagues/${leagueId}/tournaments`),
      ),
    ).then((responses) => {
      if (!active) return;
      const unique = new Map<string, AdminTournament>();
      responses.forEach((response) => {
        (response.data.tournaments ?? []).forEach((tournament: AdminTournament) => {
          if (tournament.status !== 'CANCELLED') unique.set(tournament.id, tournament);
        });
      });
      setAvailableTournaments([...unique.values()]);
      setSelectedTournamentIds((current) => current.filter((id) => unique.has(id)));
    }).catch((err) => {
      if (active) setError(err instanceof Error ? err.message : 'Unable to load league tournaments.');
    });
    return () => { active = false; };
  }, [selectedLeagueIds]);

  const matchCountsValid =
    minimumMatches.trim() !== '' && maximumMatches.trim() !== '' &&
    Number.isInteger(Number(minimumMatches)) && Number(minimumMatches) >= 3 && Number(minimumMatches) <= 100 &&
    Number.isInteger(Number(maximumMatches)) && Number(maximumMatches) >= Number(minimumMatches) && Number(maximumMatches) <= 200;

  const canCreate =
    useMemo(
      () =>
        name.trim()
          .length >=
          3 &&
        Boolean(
          startAt,
        ) &&
        Boolean(
          endAt,
        ) &&
        selectedLeagueIds.length > 0 &&
         (scopeMode === 'LEAGUE' || selectedTournamentIds.length > 0) &&
         matchCountsValid,
      [
        endAt,
        name,
        selectedLeagueIds,
        startAt,
        matchCountsValid,
         scopeMode,
         selectedTournamentIds,
       ],
    );

  function toggleLeague(
    leagueId: string,
  ) {
    setSelectedLeagueIds(
      (
        current,
      ) =>
        current.includes(
          leagueId,
        )
          ? current.filter(
              (
                id,
              ) =>
                id !==
                leagueId,
            )
          : [
              ...current,
              leagueId,
            ],
    );
  }

  async function createSeason() {
    if (
      !canCreate
    ) {
      return;
    }

    setBusy(
      'create',
    );
    setMessage(
      '',
    );
    setError(
      '',
    );

    try {
      await authenticatedRequest(
        '/admin/ballon/seasons',
        {
          method:
            'POST',
          body:
            JSON.stringify({
              name:
                name.trim(),
              startAt:
                new Date(
                  startAt +
                    'T00:00:00',
                ).toISOString(),
              endAt:
                new Date(
                  endAt +
                    'T23:59:59',
                ).toISOString(),
              minimumMatches: Number(minimumMatches),
              maximumMatches: Number(maximumMatches),
              rankingLimit,
              tournamentRequirements,
              eligibleLeagueIds:
                 scopeMode === 'LEAGUE' ? selectedLeagueIds : [],
               eligibleTournamentIds:
                 scopeMode === 'TOURNAMENT' ? selectedTournamentIds : [],
            }),
        },
      );

      setMessage(
        'Ballon season created as DRAFT.',
      );

      await load();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to create Ballon season.',
      );
    } finally {
      setBusy(
        '',
      );
    }
  }

  async function transition(
    seasonId: string,
    action:
      | 'start'
      | 'finalize'
      | 'lock'
      | 'archive',
  ) {
    setBusy(
      seasonId +
        action,
    );
    setMessage(
      '',
    );
    setError(
      '',
    );

    try {
      await authenticatedRequest(
        `/admin/ballon/seasons/${seasonId}/${action}`,
        {
          method:
            'POST',
        },
      );

      setMessage(
        `Season ${action} completed.`,
      );

      await load();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : `Unable to ${action} season.`,
      );
    } finally {
      setBusy(
        '',
      );
    }
  }

  async function deleteSeason(
    seasonId: string,
  ) {
    if (
      !(await confirmAction({
        title: 'Delete Ballon season?',
        description:
          'Delete this editable Ballon season and all of its live snapshots? This cannot delete locked history.',
        confirmLabel: 'Delete season',
        destructive: true,
      }))
    ) {
      return;
    }

    setBusy(
      seasonId + 'delete',
    );
    setMessage('');
    setError('');

    try {
      await authenticatedRequest(
        `/admin/ballon/seasons/${seasonId}`,
        {
          method: 'DELETE',
        },
      );
      setMessage(
        'Ballon season deleted. You can create a fresh season now.',
      );
      await load();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to delete Ballon season.',
      );
    } finally {
      setBusy('');
    }
  }

  return (
    <SecondaryFeaturePage
      eyebrow="Admin"
      title="FC Arena Ballon"
      subtitle="Create, start, finalize, lock and archive seasonal player ranking periods. Scoring rules freeze when a season goes LIVE."
    >
      <AdminNavigation />

      {message ? (
        <div className="rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.06] p-4 text-sm font-semibold text-emerald-300">
          {
            message
          }
        </div>
      ) : null}

      {error ? (
        <div className="rounded-2xl border border-red-400/20 bg-red-400/[0.06] p-4 text-sm font-semibold text-red-300">
          {
            error
          }
        </div>
      ) : null}

      <FcPanel className="p-5 sm:p-6">
        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-primary)]">
          New Season
        </p>

        <h2 className="mt-1 text-xl font-black">
          Create Ballon Period
        </h2>

        <div className="mt-5 flex flex-wrap gap-2">
          {(
            [
              1,
              2,
              3,
            ] as const
          ).map(
            (
              months,
            ) => (
              <button
                key={
                  months
                }
                type="button"
                onClick={() =>
                  applyPeriodPreset(
                    months,
                  )
                }
                className="rounded-xl border border-sky-300/20 bg-sky-300/[0.06] px-4 py-2.5 text-xs font-black text-[var(--theme-primary)]"
              >
                {
                  months
                } Month{
                  months >
                  1
                    ? 's'
                    : ''
                }
              </button>
            ),
          )}

          <span className="rounded-xl border border-white/[0.07] bg-white/[0.025] px-4 py-2.5 text-xs font-bold text-[var(--theme-text-secondary)]">
            Or choose custom dates below
          </span>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <label className="text-sm font-bold text-slate-300">
            Season Name
            <input
              value={
                name
              }
              onChange={
                (
                  event,
                ) =>
                  setName(
                    event
                      .target
                      .value,
                  )
              }
              className="mt-2 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none focus:border-sky-300/40"
            />
          </label>

          <label className="text-sm font-bold text-slate-300">
            Ranking Size
            <select
              value={
                rankingLimit
              }
              onChange={
                (
                  event,
                ) =>
                  setRankingLimit(
                    Number(
                      event
                        .target
                        .value,
                    ) as
                      | 10
                      | 20
                      | 50,
                  )
              }
              className="mt-2 w-full rounded-xl border border-white/10 bg-[#121821] px-4 py-3 text-sm outline-none"
            >
              <option value="10">
                Top 10
              </option>
              <option value="20">
                Top 20
              </option>
              <option value="50">
                Top 50
              </option>
            </select>
          </label>

          <label className="text-sm font-bold text-slate-300">
            Start Date
            <input
              type="date"
              value={
                startAt
              }
              onChange={
                (
                  event,
                ) =>
                  setStartAt(
                    event
                      .target
                      .value,
                  )
              }
              className="mt-2 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none"
            />
          </label>

          <label className="text-sm font-bold text-slate-300">
            End Date
            <input
              type="date"
              value={
                endAt
              }
              onChange={
                (
                  event,
                ) =>
                  setEndAt(
                    event
                      .target
                      .value,
                  )
              }
              className="mt-2 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none"
            />
          </label>

          <label className="text-sm font-bold text-slate-300">
            Minimum Matches for Eligibility
            <input
              type="number"
              min={3}
              max={100}
              value={
                minimumMatches
              }
              onChange={
                (
                  event,
                ) =>
                  setMinimumMatches(
                    event.target.value,
                  )
              }
              className="mt-2 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none"
            />
          </label>

          <label className="text-sm font-bold text-slate-300">
            Maximum Matches Counted
            <input
              type="number"
              min={Number(minimumMatches) || 1}
              max={200}
              value={maximumMatches}
              onChange={(event) =>
                setMaximumMatches(
                  event.target.value,
                )
              }
              className="mt-2 w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm outline-none"
            />
          </label>
        </div>

        {!matchCountsValid && (
          <p role="alert" className="mt-3 text-sm text-[var(--theme-primary)]">
            Enter whole numbers: minimum 3–100, maximum up to 200 and at least the minimum.
          </p>
        )}

        <div className="mt-5 rounded-xl border border-[#D9B977]/40 bg-[var(--theme-elevated)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-black text-[#8A631F] dark:text-[#D9B977]">
                Event Cup &amp; Tournament Eligibility Rules
              </p>
              <p className="mt-1 text-xs leading-5 text-[var(--theme-text-secondary)]">
                Decide how many tournaments (e.g. Monthly Event Cups in <strong>FC ARENA GLOBAL</strong>) and matches a player must complete before entering the ranked Ballon d&apos;Or podium. Set any mode to 0 to disable it.
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {[
              { label: '1 Event Cup · 3+ M', min: '3', max: '40', SOLO: 1, DUO: 0, TEAM: 0 },
              { label: '2 Event Cups · 6+ M', min: '6', max: '60', SOLO: 2, DUO: 0, TEAM: 0 },
              { label: '3 Event Cups · 10+ M', min: '10', max: '80', SOLO: 3, DUO: 0, TEAM: 0 },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setMinimumMatches(preset.min);
                  setMaximumMatches(preset.max);
                  setTournamentRequirements({ SOLO: preset.SOLO, DUO: preset.DUO, TEAM: preset.TEAM });
                }}
                className="min-h-9 rounded-full border border-[#D9B977]/50 px-3 text-[11px] font-bold text-[#8A631F] transition hover:bg-[#D9B977]/15 dark:text-[#D9B977]"
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {(['SOLO', 'DUO', 'TEAM'] as const).map((mode) => (
              <label key={mode} className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                {mode === 'SOLO' ? 'SOLO / Event Cups' : `${mode} tournaments`}
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={tournamentRequirements[mode]}
                  onChange={(event) =>
                    setTournamentRequirements((current) => ({
                      ...current,
                      [mode]: Math.max(0, Number(event.target.value) || 0),
                    }))
                  }
                  className="theme-input mt-2 w-full rounded-xl border px-3 py-2.5 text-sm outline-none"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="mt-5">
          <p className="text-sm font-bold text-[var(--theme-text)]">
            Eligible Leagues
          </p>

          <div className="mt-2 flex flex-wrap gap-2">
            {[...leagues]
              .sort((a, b) => {
                const ag = a.league.name.toUpperCase().includes('GLOBAL') ? 1 : 0;
                const bg = b.league.name.toUpperCase().includes('GLOBAL') ? 1 : 0;
                return bg - ag || a.league.name.localeCompare(b.league.name);
              })
              .map(
              (
                item,
              ) => {
                const selected =
                  selectedLeagueIds.includes(
                    item
                      .league.id,
                  );
                const isGlobal = item.league.name.toUpperCase().includes('GLOBAL');

                return (
                  <button
                    key={
                      item
                        .league.id
                    }
                    type="button"
                    onClick={() =>
                      toggleLeague(
                        item
                          .league.id,
                      )
                    }
                    className={
                      selected
                        ? 'inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#D9B977] bg-[#0C1722] px-4 py-2 text-sm font-black text-[#D9B977]'
                        : 'inline-flex min-h-10 items-center gap-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-4 py-2 text-sm font-bold text-[var(--theme-text)]'
                    }
                  >
                    <span>{item.league.name}</span>
                    {isGlobal ? (
                      <span className="rounded-full bg-[#D9B977]/20 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#8A631F] dark:text-[#F0D38F]">
                        Global
                      </span>
                    ) : null}
                  </button>
                );
              },
            )}
          </div>

          {leagues.length ===
          0 ? (
            <p className="mt-2 text-sm text-[var(--theme-text-secondary)]">
              You need League admin access to create a scoped Ballon season. Global seasons require Super Admin access.
            </p>
          ) : null}
        </div>


        <div className="mt-5 rounded-xl border border-sky-300/20 bg-sky-300/[0.04] p-4">
          <p className="text-sm font-black text-[var(--theme-primary)]">Season competition scope</p>
          <p className="mt-1 text-xs leading-5 text-[var(--theme-text-secondary)]">
            League-wide counts all verified competitions from the selected leagues.
            Selected tournaments counts only named competitions. The two scopes are not mixed.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {(['LEAGUE', 'TOURNAMENT'] as const).map((mode) => (
              <button key={mode} type="button" aria-pressed={scopeMode === mode}
                onClick={() => setScopeMode(mode)}
                className={scopeMode === mode
                  ? 'rounded-xl bg-[#38bdf8] px-4 py-2 text-xs font-black text-[#050c14]'
                  : 'rounded-xl border border-white/10 px-4 py-2 text-xs font-black text-slate-300'}>
                {mode === 'LEAGUE' ? 'All league tournaments' : 'Selected tournaments only'}
              </button>
            ))}
          </div>
          {scopeMode === 'TOURNAMENT' ? (
            <div className="mt-3">
              <p className="mb-2 text-xs font-semibold text-[var(--theme-text-secondary)]">
                Choose eligible competitions ({selectedTournamentIds.length} selected).
              </p>
              <div className="flex flex-wrap gap-2">
                {availableTournaments.map((tournament) => {
                  const checked = selectedTournamentIds.includes(tournament.id);
                  return (
                    <button key={tournament.id} type="button" aria-pressed={checked}
                      onClick={() => setSelectedTournamentIds((current) =>
                        checked ? current.filter((id) => id !== tournament.id) : [...current, tournament.id])}
                      className={checked
                        ? 'rounded-lg border border-sky-300/40 bg-sky-300/10 px-3 py-2 text-xs font-black text-[var(--theme-primary)]'
                        : 'rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300'}>
                      {tournament.name} · {tournament.mode}
                    </button>
                  );
                })}
                {availableTournaments.length === 0 ? (
                  <p className="text-xs text-[var(--theme-primary)]">No eligible tournaments found in the selected leagues.</p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <div className="mt-5 rounded-xl border border-white/[0.07] bg-white/[0.025] p-4 text-xs leading-6 text-[var(--theme-text-secondary)]">
          Default rating: Match Performance 21 · Attack 14 · Defence 10.5 · Goal Difference 10.5 · Big Matches 10.5 · Consistency 3.5 (70% on-pitch) + Arena Fantasy 30 (30% Fantasy points). These weights are server-validated and become immutable after Start.
        </div>

        <button
          type="button"
          disabled={
            !canCreate ||
            busy ===
              'create'
          }
          onClick={() =>
            void createSeason()
          }
          className="mt-5 rounded-xl bg-[#38bdf8] px-5 py-3 text-sm font-black text-[#050c14] disabled:opacity-40"
        >
          {
            busy ===
            'create'
              ? 'Creating...'
              : 'Create Draft Season'
          }
        </button>
      </FcPanel>

      <section>
        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-text-secondary)]">
          Ballon Seasons
        </p>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {seasons.map(
            (
              season,
            ) => (
              <FcPanel
                key={
                  season.id
                }
                className="p-5"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-xl font-black">
                      {
                        season.name
                      }
                    </h2>

                    <p className="mt-2 text-xs text-[var(--theme-text-secondary)]">
                      {isoDate(
                        season.startAt,
                      )}{' '}
                      →{' '}
                      {isoDate(
                        season.endAt,
                      )}
                    </p>

                    <p className="mt-2 text-xs theme-muted">
                       Minimum{' '}
                       {
                         season.minimumMatches
                       }{' '}
                       matches · max{' '}
                       {season.maximumMatches ?? 40}{' '}
                       counted · Top{' '}
                      {
                        season.rankingLimit
                      }
                    </p>
                  </div>

                  <FcStatusBadge
                    label={
                      season.status
                    }
                    tone={
                      season.status ===
                        'LOCKED' ||
                      season.status ===
                        'ARCHIVED'
                        ? 'emerald'
                        : season.status ===
                            'LIVE'
                          ? 'cyan'
                          : 'amber'
                    }
                  />
                </div>

                <p className="mt-2 text-xs text-[var(--theme-text-secondary)]">
                  Tournament mix: {season.tournamentRequirements?.SOLO ?? 0} SOLO · {season.tournamentRequirements?.DUO ?? 0} DUO · {season.tournamentRequirements?.TEAM ?? 0} TEAM
                </p>

                <p className="mt-2 text-xs font-semibold text-sky-300">
                   {season.eligibleTournamentIds?.length
                     ? 'Selected tournament scope · ' + season.eligibleTournamentIds.length + ' competitions'
                     : 'League-wide season scope'}
                 </p>

                 <div className="mt-5 flex flex-wrap gap-2">
                  {season.status ===
                  'DRAFT' ? (
                    <button
                      type="button"
                      disabled={
                        Boolean(
                          busy,
                        )
                      }
                      onClick={() =>
                        void transition(
                          season.id,
                          'start',
                        )
                      }
                      className="rounded-xl bg-sky-400 px-4 py-2.5 text-xs font-black text-[#031019]"
                    >
                      Start Season
                    </button>
                  ) : null}

                  {season.status ===
                  'LIVE' ? (
                    <button
                      type="button"
                      disabled={
                        Boolean(
                          busy,
                        )
                      }
                      onClick={() =>
                        void transition(
                          season.id,
                          'finalize',
                        )
                      }
                      className="rounded-xl border border-sky-300/30 bg-sky-300/10 px-4 py-2.5 text-xs font-black text-[var(--theme-primary)]"
                    >
                      Finalize
                    </button>
                  ) : null}

                  {season.status ===
                  'FINALIZING' ? (
                    <button
                      type="button"
                      disabled={
                        Boolean(
                          busy,
                        )
                      }
                      onClick={() =>
                        void transition(
                          season.id,
                          'lock',
                        )
                      }
                      className="rounded-xl bg-[#38bdf8] px-4 py-2.5 text-xs font-black text-[#050c14]"
                    >
                      Lock Final Ranking
                    </button>
                  ) : null}

                  {season.status ===
                  'LOCKED' ? (
                    <button
                      type="button"
                      disabled={
                        Boolean(
                          busy,
                        )
                      }
                      onClick={() =>
                        void transition(
                          season.id,
                          'archive',
                        )
                      }
                      className="rounded-xl border border-white/10 px-4 py-2.5 text-xs font-black text-slate-300"
                    >
                      Archive
                    </button>
                  ) : null}

                  {season.status !== 'LOCKED' &&
                  season.status !== 'ARCHIVED' ? (
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => void deleteSeason(season.id)}
                      className="rounded-xl border border-red-400/25 bg-red-400/[0.06] px-4 py-2.5 text-xs font-black text-red-300"
                    >
                      {busy === season.id + 'delete' ? 'Deleting...' : 'Delete & Restart'}
                    </button>
                  ) : null}
                </div>
              </FcPanel>
            ),
          )}

          {seasons.length ===
          0 ? (
            <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)]">
              No Ballon seasons created yet.
            </FcPanel>
          ) : null}
        </div>
      </section>
    </SecondaryFeaturePage>
  );
}
