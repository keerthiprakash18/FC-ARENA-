'use client';

import Link from 'next/link';

import {
  useParams,
  useRouter,
} from 'next/navigation';

import {
  useEffect,
  useMemo,
  useCallback,
  useState,
} from 'react';

import type {
  FormEvent,
} from 'react';

import { AppShell } from '@/components/app/app-shell';
import { BackHeader } from '@/components/app/back-header';
import { TournamentNavigation } from '@/components/tournaments/tournament-navigation';
import { isRoundRobinLeague } from '@/lib/tournament-ui-context';

import {
  FixtureCard,
  type FixtureForUi,
} from '@/components/tournaments/fixture-card';

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from '@/lib/auth-client';
import { ApiError } from '@/lib/api';
import { FcErrorState, FcLoadingScreen, FcNotice } from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import { MatchdayDatesPanel } from '@/components/tournaments/matchday-dates-panel';
import { formatMatchdayDateRange } from '@/lib/matchday-dates';
import { TournamentFixtureStart } from '@/components/tournaments/tournament-fixture-start';
import type { EntryLimitTournament } from '@/components/tournaments/tournament-entry-limit';


type GroupFixture =
  FixtureForUi & {
    group: {
      id: string;
      name: string;
      position: number;
    } | null;
  };


interface Tournament extends EntryLimitTournament {
  id: string;
  leagueId: string;
  name: string;
  code: string;
  status: string;
  fixturesGeneratedAt: string | null;
  competitionFormat: string;
  groupMode: string;
  playoffSource: string;
  legType: string;

  dailyMatchLimit: number;
  matchesPerParticipantPerDay: number;
  matchDurationMinutes: number;

  isLeagueAdmin: boolean;
  canManageFixtures: boolean;

  league: {
    id: string;
    name: string;
    code: string;
  };
}


export default function TournamentFixturesPage() {
  const params =
    useParams<{
      tournamentId: string;
    }>();

  const router =
    useRouter();

  const tournamentId =
    params.tournamentId;

  const [
    user,
    setUser,
  ] =
    useState<CurrentUser | null>(
      null,
    );

  const [
    tournament,
    setTournament,
  ] =
    useState<Tournament | null>(
      null,
    );

  const [
    fixtures,
    setFixtures,
  ] =
    useState<GroupFixture[]>(
      [],
    );

  const [
    selectedGroup,
    setSelectedGroup,
  ] =
    useState('ALL');

  const [
    selectedMatchday,
    setSelectedMatchday,
  ] =
    useState('ALL');

  const [
    loading,
    setLoading,
  ] =
    useState(true);

  const [
    busy,
    setBusy,
  ] =
    useState(false);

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

  const [loadError, setLoadError] = useState('');
  const [retryKey, setRetryKey] = useState(0);


  const loadFixtures = useCallback(async () => {
    const response =
      await authenticatedRequest<{
        success: true;

        data: {
          fixtures: GroupFixture[];
          competitionFormat?: string;
          legType?: string;
        };

        error: null;
      }>(
        `/tournaments/${tournamentId}/fixtures`,
      );

    setFixtures(response.data.fixtures.map(fixture => ({
      ...fixture,
      competitionFormat: response.data.competitionFormat,
      legType: response.data.legType,
    })));
  }, [tournamentId]);


  useEffect(() => {
    setLoading(true);
    setLoadError('');
    async function load() {
      try {
        const current =
          await getCurrentUser();

        setUser(
          current,
        );

        const tournamentResponse =
          await authenticatedRequest<{
            success: true;

            data: {
              tournament:
                Tournament;
            };

            error: null;
          }>(
            `/tournaments/${tournamentId}`,
          );

        setTournament(
          tournamentResponse
            .data
            .tournament,
        );

        await loadFixtures();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          router.replace('/login');
          return;
        }
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Unable to load tournament fixtures.',
        );
      } finally {
        setLoading(
          false,
        );
      }
    }

    void load();
  }, [
    loadFixtures,
    router,
    tournamentId,
    retryKey,
  ]);


  useEffect(() => {
    let cancelled =
      false;

    let syncing = false;
    async function syncOpponentFixtureUpdates() {
      if (
        syncing ||
        document.visibilityState ===
          'hidden' ||
        navigator.onLine === false
      ) {
        return;
      }
      syncing = true;

      try {
        const response =
          await authenticatedRequest<{
            success: true;

            data: {
              fixtures: GroupFixture[];
              competitionFormat?: string;
              legType?: string;
            };

            error: null;
          }>(
            `/tournaments/${tournamentId}/fixtures`,
          );

        if (
          !cancelled
        ) {
          setFixtures(response.data.fixtures.map(fixture => ({
            ...fixture,
            competitionFormat: response.data.competitionFormat,
            legType: response.data.legType,
          })));
        }
      } catch {
        // Keep the current fixture list.
        // The next focus/poll can retry.
      } finally {
        syncing = false;
      }
    }

    const interval =
      window.setInterval(
        () => {
          void syncOpponentFixtureUpdates();
        },
        15_000,
      );

    const onFocus =
      () => {
        void syncOpponentFixtureUpdates();
      };

    const onVisibilityChange =
      () => {
        if (
          document.visibilityState ===
          'visible'
        ) {
          void syncOpponentFixtureUpdates();
        }
      };

    window.addEventListener(
      'focus',
      onFocus,
    );

    document.addEventListener(
      'visibilitychange',
      onVisibilityChange,
    );

    return () => {
      cancelled =
        true;

      window.clearInterval(
        interval,
      );

      window.removeEventListener(
        'focus',
        onFocus,
      );

      document.removeEventListener(
        'visibilitychange',
        onVisibilityChange,
      );
    };
  }, [
    tournamentId,
  ]);


  const groups =
    useMemo(
      () => {
        const map =
          new Map<
            string,
            {
              id: string;
              name: string;
              position: number;
            }
          >();

        for (
          const fixture
          of fixtures
        ) {
          if (
            fixture.group
          ) {
            map.set(
              fixture.group.id,
              fixture.group,
            );
          }
        }

        return Array.from(
          map.values(),
        ).sort(
          (
            a,
            b,
          ) =>
            a.position -
            b.position,
        );
      },
      [
        fixtures,
      ],
    );


  // A round-robin can also have genuinely configured groups; suppress
  // group labels only when there are no actual tournament groups.
  const isLeagueTable = groups.length === 0 &&
    (isRoundRobinLeague(tournament?.competitionFormat)
      || (tournament?.competitionFormat === 'GROUP_STAGE_KNOCKOUT'
        && tournament?.groupMode === 'SINGLE_GROUP'
        && tournament?.playoffSource === 'OVERALL_STANDINGS'));

  const filteredByGroup =
    useMemo(
      () => {
        if (
          selectedGroup ===
          'ALL'
        ) {
          return fixtures;
        }

        return fixtures.filter(
          (fixture) =>
            fixture.group
              ?.id ===
            selectedGroup,
        );
      },
      [
        fixtures,
        selectedGroup,
      ],
    );


  const isDoubleLeg =
    tournament?.competitionFormat ===
      'DOUBLE_ROUND_ROBIN' ||
    tournament?.legType ===
      'HOME_AWAY';

  const competitionLabel =
    isDoubleLeg
      ? 'Double Leg · Home & Away'
      : 'Single Leg';

  const legBoundaryByGroup =
    useMemo(
      () => {
        const maximums =
          new Map<string, number>();

        if (!isDoubleLeg) {
          return maximums;
        }

        for (
          const fixture
          of fixtures
        ) {
          if (
            typeof fixture.matchday !==
            'number'
          ) {
            continue;
          }

          const scope =
            fixture.group?.id ??
            'SINGLE';

          maximums.set(
            scope,
            Math.max(
              maximums.get(
                scope,
              ) ?? 0,
              fixture.matchday,
            ),
          );
        }

        for (
          const [
            scope,
            maximum,
          ]
          of maximums
        ) {
          if (
            maximum % 2 ===
            0
          ) {
            maximums.set(
              scope,
              maximum / 2,
            );
          } else {
            maximums.delete(
              scope,
            );
          }
        }

        return maximums;
      },
      [
        fixtures,
        isDoubleLeg,
      ],
    );


  const matchdays =
    useMemo(
      () =>
        Array.from(
          new Set(
            filteredByGroup
              .map(
                (fixture) =>
                  fixture.matchday,
              )
              .filter(
                (
                  value,
                ): value is number =>
                  typeof value ===
                  'number',
              ),
          ),
        ).sort(
          (
            a,
            b,
          ) =>
            a - b,
        ),
      [
        filteredByGroup,
      ],
    );

  const allMatchdays = useMemo(
    () =>
      Array.from(
        new Set(
          fixtures
            .map((fixture) => fixture.matchday ?? fixture.roundNumber)
            .filter((value): value is number => typeof value === 'number'),
        ),
      ).sort((a, b) => a - b),
    [fixtures],
  );

  const existingDateByMatchday = useMemo(() => {
    const map = new Map<number, string | null>();
    for (const fixture of fixtures) {
      const md = fixture.matchday ?? fixture.roundNumber;
      if (!map.has(md)) map.set(md, fixture.scheduledAt ?? null);
      else if (!map.get(md) && fixture.scheduledAt) map.set(md, fixture.scheduledAt);
    }
    return map;
  }, [fixtures]);

  const { editableUndatedMatchdays, lockedUndatedMatchdays } = useMemo(() => {
    const editableUndated = new Set<number>();
    const lockedUndated = new Set<number>();
    for (const fixture of fixtures) {
      if (fixture.scheduledAt || fixture.status === 'CANCELLED') continue;
      const md = fixture.matchday ?? fixture.roundNumber;
      if (fixture.status === 'COMPLETED' || fixture.status === 'LIVE' || fixture.status === 'FORFEIT') {
        lockedUndated.add(md);
      } else {
        editableUndated.add(md);
      }
    }
    for (const md of editableUndated) lockedUndated.delete(md);
    return {
      editableUndatedMatchdays: editableUndated.size,
      lockedUndatedMatchdays: lockedUndated.size,
    };
  }, [fixtures]);

  const matchdayDatesByKey = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const fixture of filteredByGroup) {
      if (typeof fixture.matchday !== 'number') continue;
      if (!map.has(fixture.matchday)) map.set(fixture.matchday, []);
      if (fixture.scheduledAt) map.get(fixture.matchday)!.push(fixture.scheduledAt);
    }
    return map;
  }, [filteredByGroup]);


  const visibleFixtures =
    useMemo(
      () => {
        if (
          selectedMatchday ===
          'ALL'
        ) {
          return filteredByGroup;
        }

        return filteredByGroup.filter(
          (fixture) =>
            fixture.matchday ===
            Number(
              selectedMatchday,
            ),
        );
      },
      [
        filteredByGroup,
        selectedMatchday,
      ],
    );


  const groupedFixtures =
    useMemo(
      () => {
        const result =
          new Map<
            string,
            {
              groupId: string;
              groupName: string;
              groupPosition: number;
              matchdays: Map<
                number,
                GroupFixture[]
              >;
            }
          >();

        for (
          const fixture
          of visibleFixtures
        ) {
          const groupKey =
            fixture.group
              ?.id ??
            'SINGLE';

          const groupName =
            fixture.group
              ?.name ??
            'Tournament Fixtures';

          const groupPosition =
            fixture.group
              ?.position ??
            1;

          if (
            !result.has(
              groupKey,
            )
          ) {
            result.set(
              groupKey,
              {
                groupId:
                  groupKey,
                groupName,
                groupPosition,
                matchdays:
                  new Map(),
              },
            );
          }

          const matchday =
            fixture.matchday ??
            fixture.roundNumber;

          const group =
            result.get(
              groupKey,
            )!;

          if (
            !group.matchdays.has(
              matchday,
            )
          ) {
            group.matchdays.set(
              matchday,
              [],
            );
          }

          group.matchdays
            .get(
              matchday,
            )!
            .push(
              fixture,
            );
        }

        return Array.from(
          result.values(),
        ).sort(
          (
            a,
            b,
          ) =>
            a.groupPosition -
            b.groupPosition,
        );
      },
      [
        visibleFixtures,
      ],
    );


  function selectGroup(
    groupId: string,
  ) {
    setSelectedGroup(
      groupId,
    );

    setSelectedMatchday(
      'ALL',
    );
  }


  async function updateSettings(
    event:
      FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (!tournament) {
      return;
    }

    const data =
      new FormData(
        event.currentTarget,
      );

    setBusy(true);
    setMessage('');
    setError('');

    try {
      const response =
        await authenticatedRequest<{
          success: true;

          data: {
            message: string;
          };

          error: null;
        }>(
          `/tournaments/${tournamentId}/scheduling-settings`,
          {
            method:
              'PATCH',

            body:
              JSON.stringify({
                dailyMatchLimit:
                  Number(
                    data.get(
                      'dailyMatchLimit',
                    ),
                  ),

                matchesPerParticipantPerDay:
                  Number(
                    data.get(
                      'matchesPerParticipantPerDay',
                    ),
                  ),

                matchDurationMinutes:
                  Number(
                    data.get(
                      'matchDurationMinutes',
                    ),
                  ),
              }),
          },
        );

      setMessage(
        response.data.message,
      );

      const updated =
        await authenticatedRequest<{
          success: true;

          data: {
            tournament:
              Tournament;
          };

          error: null;
        }>(
          `/tournaments/${tournamentId}`,
        );

      setTournament(
        updated.data.tournament,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to update scheduling settings.',
      );
    } finally {
      setBusy(false);
    }
  }


  if (loadError) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcErrorState
          message={loadError}
          onRetry={() => setRetryKey((k) => k + 1)}
        />
      </AppShell>
    );
  }

  if (
    loading ||
    !user ||
    !tournament
  ) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcLoadingScreen label="Loading fixtures…" embedded />
      </AppShell>
    );
  }


  return (
    <AppShell
      currentUser={user}
      playerName={
        user.player
          ?.identity
          ?.inGameName
      }
    >
      <div className="fc-tournament-fixtures space-y-6">
        <BackHeader
          backHref={'/tournaments/' + tournamentId}
          backLabel="Tournament overview"
          eyebrow="Fixture center"
          title={tournament.name}
          subtitle={competitionLabel + (isDoubleLeg ? ' · Both legs count toward the standings' : '')}
        />
        <TournamentNavigation tournamentId={tournamentId} />
        <TournamentFixtureStart tournament={tournament} />


        <FcNotice>{message}</FcNotice>
        <FcNotice tone="error">{error}</FcNotice>


        {tournament.canManageFixtures && allMatchdays.length > 0 ? (
          <MatchdayDatesPanel
            tournamentId={tournamentId}
            matchdays={allMatchdays}
            existingDatesByMatchday={existingDateByMatchday}
            editableUndatedMatchdays={editableUndatedMatchdays}
            lockedUndatedMatchdays={lockedUndatedMatchdays}
            onApplied={async (msg) => {
              setError('');
              setMessage(msg);
              await loadFixtures();
            }}
            onError={(msg) => setError(msg)}
          />
        ) : null}

        {tournament.isLeagueAdmin ? (
          <section className="theme-panel rounded-2xl border p-5">

            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-400">
                Admin
              </p>

              <h2 className="mt-1 text-xl font-black">
                Scheduling Rules
              </h2>
            </div>

            <form
              onSubmit={
                updateSettings
              }
              className="mt-5 grid gap-3 md:grid-cols-3"
            >
              <label className="grid gap-2 text-xs font-bold text-[var(--theme-text-secondary)]">
                DAILY MATCH LIMIT

                <input
                  name="dailyMatchLimit"
                  type="number"
                  min="1"
                  max="256"
                  defaultValue={
                    tournament.dailyMatchLimit
                  }
                  required
                  className="theme-input min-h-11 rounded-xl border px-4 text-sm"
                />
              </label>


              <label className="grid gap-2 text-xs font-bold text-[var(--theme-text-secondary)]">
                MATCHES / ENTRY / DAY

                <input
                  name="matchesPerParticipantPerDay"
                  type="number"
                  min="1"
                  max="20"
                  defaultValue={
                    tournament.matchesPerParticipantPerDay
                  }
                  required
                  className="theme-input min-h-11 rounded-xl border px-4 text-sm"
                />
              </label>


              <label className="grid gap-2 text-xs font-bold text-[var(--theme-text-secondary)]">
                MATCH DURATION

                <input
                  name="matchDurationMinutes"
                  type="number"
                  min="10"
                  max="300"
                  defaultValue={
                    tournament.matchDurationMinutes
                  }
                  required
                  className="theme-input min-h-11 rounded-xl border px-4 text-sm"
                />
              </label>


              <button
                type="submit"
                disabled={
                  busy
                }
                className="theme-primary-button min-h-11 rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-50 md:col-span-3"
              >
                Save Scheduling Rules
              </button>
            </form>

          </section>
        ) : null}


        <section className="theme-panel rounded-2xl border p-5">

          {!isLeagueTable ? <>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-[var(--theme-text-secondary)]">
            Group Filter
          </p>

          <div className="mt-4 flex gap-2 overflow-x-auto pb-1">

            <button
              type="button"
              onClick={() =>
                selectGroup(
                  'ALL',
                )
              }
              className={`shrink-0 rounded-xl px-4 py-3 text-sm font-black ${
                selectedGroup ===
                'ALL'
                  ? 'bg-sky-400 text-[#041019]'
                  : 'border border-white/10 text-[var(--theme-text-secondary)]'
              }`}
            >
              All Groups
            </button>


            {groups.map(
              (group) => (
                <button
                  key={
                    group.id
                  }
                  type="button"
                  onClick={() =>
                    selectGroup(
                      group.id,
                    )
                  }
                  className={`shrink-0 rounded-xl px-4 py-3 text-sm font-black ${
                    selectedGroup ===
                    group.id
                      ? 'bg-sky-400 text-[#041019]'
                      : 'border border-white/10 text-[var(--theme-text-secondary)]'
                  }`}
                >
                  {
                    group.name
                  }
                </button>
              ),
            )}

          </div>


          </> : null}
          <div className={isLeagueTable ? 'pt-1' : 'mt-5 border-t border-white/10 pt-5'}>

            <p className="text-xs font-black uppercase tracking-[0.18em] text-[var(--theme-text-secondary)]">
              Matchday
            </p>

            <div className="mt-4 flex gap-2 overflow-x-auto pb-1">

              <button
                type="button"
                aria-pressed={selectedMatchday === 'ALL'}
                onClick={() =>
                  setSelectedMatchday(
                    'ALL',
                  )
                }
                className={`shrink-0 rounded-xl px-4 py-2 text-xs font-black ${
                  selectedMatchday ===
                  'ALL'
                    ? 'theme-primary-button'
                    : 'theme-secondary-button'
                }`}
              >
                All
              </button>


              {matchdays.map(
                (
                  matchday,
                ) => {
                  const chipDate = formatMatchdayDateRange(
                    matchdayDatesByKey.get(matchday) ?? [],
                    true,
                  );
                  return (
                    <button
                      key={
                        matchday
                      }
                      type="button"
                      aria-pressed={selectedMatchday === String(matchday)}
                      onClick={() =>
                        setSelectedMatchday(
                          String(
                            matchday,
                          ),
                        )
                      }
                      className={`inline-flex shrink-0 flex-col items-center rounded-xl px-3.5 py-2 text-xs font-black leading-tight ${
                        selectedMatchday ===
                        String(
                          matchday,
                        )
                          ? 'theme-primary-button'
                          : 'theme-secondary-button'
                      }`}
                    >
                      <span>MD {matchday}</span>
                      {chipDate ? (
                        <span className="mt-0.5 text-[10px] font-semibold opacity-80 tabular-nums">
                          {chipDate}
                        </span>
                      ) : null}
                    </button>
                  );
                },
              )}

            </div>
          </div>

        </section>


        <section className="grid grid-cols-2 gap-3 md:grid-cols-4">

          <article className="theme-panel rounded-2xl border p-4">
            <p className="text-[10px] font-black uppercase tracking-wider theme-muted">
              Fixtures
            </p>

            <p className="mt-2 text-3xl font-black">
              {
                visibleFixtures.length
              }
            </p>
          </article>


          <article className="theme-panel rounded-2xl border p-4">
            <p className="text-[10px] font-black uppercase tracking-wider theme-muted">
              {isLeagueTable ? 'Format' : 'Groups'}
            </p>

            <p className="mt-2 text-3xl font-black">
              {
                isLeagueTable ? 'League' : (groups.length || 1)
              }
            </p>
          </article>


          <article className="theme-panel rounded-2xl border p-4">
            <p className="text-[10px] font-black uppercase tracking-wider theme-muted">
              Scheduled
            </p>

            <p className="mt-2 text-3xl font-black text-emerald-300">
              {
                visibleFixtures.filter(
                  (fixture) =>
                    Boolean(
                      fixture.scheduledAt,
                    ),
                ).length
              }
            </p>
          </article>


          <article className="theme-panel rounded-2xl border p-4">
            <p className="text-[10px] font-black uppercase tracking-wider theme-muted">
              Completed
            </p>

            <p className="mt-2 text-3xl font-black text-sky-300">
              {
                visibleFixtures.filter(
                  (fixture) =>
                    fixture.status ===
                    'COMPLETED',
                ).length
              }
            </p>
          </article>

        </section>


        {groupedFixtures.length ===
        0 ? (
          <section className="rounded-[24px] border border-dashed border-[var(--theme-border)] p-12 text-center">

            <p className="theme-text text-lg font-black">
              No fixtures available.
            </p>

            <p className="mt-2 text-sm theme-muted">
              Create fixtures with the approved teams whenever you are ready.
            </p>

            <Link
              href={`/tournaments/${tournamentId}/groups`}
              scroll
              className="theme-primary-button mt-5 inline-flex min-h-11 items-center rounded-xl px-5 py-3 text-sm font-black"
            >
              Open Group Manager
            </Link>

          </section>
        ) : (
          <div className="space-y-8">

            {groupedFixtures.map(
              (
                group,
              ) => (
                <section
                  key={
                    group.groupName
                  }
                  className="space-y-5"
                >

                  <div className="flex items-end justify-between border-b border-[var(--theme-border)] pb-4">

                    <div>
                      <p className="text-xs font-black uppercase tracking-[0.2em] text-sky-700 dark:text-[#7dd3fc]">
                        {isLeagueTable ? 'League matchdays' : 'Competition Group'}
                      </p>

                      <h2 className="mt-1 text-3xl font-black">
                        {
                          isLeagueTable ? 'League fixtures' : group.groupName
                        }
                      </h2>
                    </div>

                    <p className="text-xs font-black theme-muted">
                      {
                        Array.from(
                          group.matchdays.values(),
                        ).reduce(
                          (
                            total,
                            items,
                          ) =>
                            total +
                            items.length,
                          0,
                        )
                      }{' '}
                      Fixtures
                    </p>

                  </div>


                  {Array.from(
                    group.matchdays.entries(),
                  )
                    .sort(
                      (
                        [a],
                        [b],
                      ) =>
                        a - b,
                    )
                    .map(
                      ([
                        matchday,
                        items,
                      ]) => {
                        const headerDate = formatMatchdayDateRange(
                          items.map((item) => item.scheduledAt),
                        );
                        return (
                        <article
                          key={
                            matchday
                          }
                          className="theme-panel rounded-2xl border p-5 md:p-6"
                        >

                          <div className="flex flex-wrap items-center justify-between gap-3">

                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-[10px] font-black uppercase tracking-[0.18em] theme-muted">
                                  Matchday
                                </p>

                                {headerDate ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-2.5 py-0.5 text-[11px] font-bold theme-text tabular-nums">
                                    <FcIcon name="calendar" size={12} />
                                    {headerDate}
                                  </span>
                                ) : tournament.canManageFixtures ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-bold text-[var(--theme-primary)] dark:text-[var(--theme-primary)]">
                                    Date not set
                                  </span>
                                ) : null}

                                {isDoubleLeg &&
                                legBoundaryByGroup.get(
                                  group.groupId,
                                ) ? (
                                  <span className="rounded-full border border-sky-400/20 bg-sky-400/[0.07] px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[var(--theme-primary)]">
                                    {
                                      matchday <=
                                      legBoundaryByGroup.get(
                                        group.groupId,
                                      )!
                                        ? 'Leg 1'
                                        : 'Leg 2'
                                    }
                                  </span>
                                ) : null}
                              </div>

                              <h3 className="mt-1 text-2xl font-black">
                                Matchday {
                                  matchday
                                }
                              </h3>
                            </div>


                            <span className="rounded-full border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-3 py-1.5 text-xs font-black theme-secondary-text">
                              {
                                items.length
                              }{' '}
                              Matches
                            </span>

                          </div>


                          <div className="mt-5 grid gap-4 xl:grid-cols-2">

                            {items
                              .sort(
                                (
                                  a,
                                  b,
                                ) =>
                                  a.bracketPosition -
                                  b.bracketPosition,
                              )
                              .map(
                                (
                                  fixture,
                                ) => (
                                  <FixtureCard
                                    key={
                                      fixture.id
                                    }
                                    fixture={
                                      fixture
                                    }
                                    isAdmin={
                                      tournament.canManageFixtures
                                    }
                                    onChanged={
                                      loadFixtures
                                    }
                                  />
                                ),
                              )}

                          </div>

                        </article>
                        );
                      },
                    )}

                </section>
              ),
            )}

          </div>
        )}

      </div>
    </AppShell>
  );
}
