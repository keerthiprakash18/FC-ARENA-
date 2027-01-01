'use client';

import { AwardCeremony } from '@/components/fc/award-ceremony';
import Image from 'next/image';
import Link from 'next/link';
import {
  useEffect,
  useMemo,
  useState,
} from 'react';

import {
  FcCrest,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import {
  SecondaryFeaturePage,
} from '@/components/fc/secondary-feature-page';
import {
  authenticatedRequest,
} from '@/lib/auth-client';

interface SeasonWinner {
  userId: string;
  fullName: string;
  inGameName: string | null;
  playerCode: string | null;
  profileImageUrl: string | null;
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
  tournamentRequirements?: {
    SOLO?: number;
    DUO?: number;
    TEAM?: number;
  };
  finalWinnerUserId: string | null;
  risingStarUserId: string | null;
  winner: SeasonWinner | null;
  risingStar: SeasonWinner | null;
}

function nameFor(
  player:
    | SeasonWinner
    | null,
) {
  if (!player) {
    return 'To be decided';
  }

  return (
    player.inGameName ||
    player.fullName
  );
}

export default function BallonSeasonsPage() {
  const [
    seasons,
    setSeasons,
  ] =
    useState<Season[]>(
      [],
    );

  const [
    error,
    setError,
  ] =
    useState('');

  const [retryCount, setRetryCount] = useState(0);

  const [
    filter,
    setFilter,
  ] =
    useState<
      'ALL' |
      'LIVE' |
      'PAST'
    >(
      'ALL',
    );

  const visibleSeasons =
    useMemo(
      () =>
        seasons.filter(
          (
            season,
          ) =>
            filter ===
            'ALL'
              ? true
              : filter ===
                  'LIVE'
                ? season.status ===
                    'LIVE' ||
                  season.status ===
                    'FINALIZING'
                : season.status ===
                    'LOCKED' ||
                  season.status ===
                    'ARCHIVED',
        ),
      [
        seasons,
        filter,
      ],
    );

  const liveCount =
    seasons.filter(
      (
        season,
      ) =>
        season.status ===
          'LIVE' ||
        season.status ===
          'FINALIZING',
    ).length;

  const pastCount =
    seasons.filter(
      (
        season,
      ) =>
        season.status ===
          'LOCKED' ||
        season.status ===
          'ARCHIVED',
    ).length;

  useEffect(() => {
    let active = true;
    let inFlight = false;
    let interval: number | undefined;
    const stopPolling = () => {
      if (interval !== undefined) {
        window.clearInterval(interval);
        interval = undefined;
      }
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshOnFocus);
    };
    async function loadSeasons() {
      if (!active || inFlight) return;
      inFlight = true;
      try {
        const response = await authenticatedRequest<any>('/ballon/seasons');
        if (active) {
          const next: Season[] = response.data.seasons ?? [];
          setSeasons(next);
          if (
            next.length > 0 &&
            next.every((season) => season.status === 'LOCKED' || season.status === 'ARCHIVED')
          ) {
            stopPolling();
          }
          setError('');
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load Ballon seasons.');
      } finally {
        inFlight = false;
      }
    }
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') void loadSeasons();
    };
    void loadSeasons();
    interval = window.setInterval(refreshOnFocus, 10_000);
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshOnFocus);
    return () => {
      active = false;
      stopPolling();
    };
  }, [retryCount]);

  const latestWinner = seasons.find(season => season.winner && ['LOCKED', 'ARCHIVED'].includes(season.status));

  return (
    <SecondaryFeaturePage
      eyebrow="Hall of Honours"
      title="FC Arena Ballon Seasons"
      subtitle="Live, locked and archived seasonal player honours."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/awards"
            className="text-sm font-black text-[var(--theme-text-secondary)] transition hover:text-[var(--theme-primary)]"
          >
            ← Awards
          </Link>

          <Link
            href="/awards/hall-of-fame"
            className="text-sm font-black text-[var(--theme-primary)] transition hover:text-[var(--theme-primary)]"
          >
            Hall of Fame →
          </Link>
        </div>

        <Image
          src="/awards/fc-arena-ballon-mark.svg"
          alt="FC Arena Ballon"
          width={52}
          height={52}
          className="h-12 w-12"
        />
      </div>

      {latestWinner?.winner && <AwardCeremony variant="ballon" title={latestWinner.name} winner={nameFor(latestWinner.winner)} />}
      <FcPanel className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {[
              ['ALL', `All ${seasons.length}`],
              ['LIVE', `Live ${liveCount}`],
              ['PAST', `Past ${pastCount}`],
            ].map(
              (
                item,
              ) => (
                <button
                  key={
                    item[0]
                  }
                  type="button"
                  onClick={() =>
                    setFilter(
                      item[0] as
                        | 'ALL'
                        | 'LIVE'
                        | 'PAST',
                    )
                  }
                  className={
                    filter ===
                    item[0]
                      ? 'theme-primary-button min-h-9 rounded-lg px-4 text-xs font-black'
                      : 'theme-secondary-button min-h-9 rounded-lg border px-4 text-xs font-semibold'
                  }
                >
                  {
                    item[1]
                  }
                </button>
              ),
            )}
          </div>

          <span className="text-xs theme-muted">
            Locked seasons preserve immutable final rankings.
          </span>
        </div>
      </FcPanel>

      <section className="grid gap-4 lg:grid-cols-2">
        {visibleSeasons.map(
          (
            season,
          ) => (
            <Link
              key={
                season.id
              }
              href={
                `/awards/ballon/${season.id}`
              }
              className="group"
            >
              <FcPanel className="h-full p-5 transition group-hover:border-sky-400/25">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-primary)]">
                      Seasonal Player Honour
                    </p>

                    <h2 className="mt-2 text-xl font-black">
                      {
                        season.name
                      }
                    </h2>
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
                          : 'slate'
                    }
                  />
                </div>

                <p className="mt-3 text-xs text-[var(--theme-text-secondary)]">
                  {new Date(
                    season.startAt,
                  ).toLocaleDateString()}{' '}
                  →{' '}
                  {new Date(
                    season.endAt,
                  ).toLocaleDateString()}
                </p>

                <div className="mt-5 grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                    <p className="text-[11px] font-black uppercase tracking-wider theme-muted">
                      Ballon Winner
                    </p>

                    <div className="mt-2 flex items-center gap-2 min-w-0">
                      <FcCrest name={nameFor(season.winner)} imageUrl={season.winner?.profileImageUrl} size="sm" />
                      <p className="flex min-w-0 items-center gap-1.5 text-sm font-black">
                        <FcIcon name="trophy" size={14} className="shrink-0 text-[var(--theme-primary)]" />
                        <span className="truncate">
                          {nameFor(
                            season.winner,
                          )}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                    <p className="text-[11px] font-black uppercase tracking-wider theme-muted">
                      Rising Star
                    </p>

                    <div className="mt-2 flex items-center gap-2 min-w-0">
                      <FcCrest name={nameFor(season.risingStar)} imageUrl={season.risingStar?.profileImageUrl} size="sm" />
                      <p className="flex min-w-0 items-center gap-1.5 text-sm font-black">
                        <FcIcon name="sparkle" size={14} className="shrink-0 text-[var(--theme-primary)]" />
                        <span className="truncate">
                          {nameFor(
                            season.risingStar,
                          )}
                        </span>
                      </p>
                    </div>
                  </div>
                </div>

                <p className="mt-4 text-xs theme-muted">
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

                 <p className="mt-2 text-xs theme-muted">
                   Mix: {season.tournamentRequirements?.SOLO ?? 0} SOLO · {season.tournamentRequirements?.DUO ?? 0} DUO · {season.tournamentRequirements?.TEAM ?? 0} TEAM
                 </p>
              </FcPanel>
            </Link>
          ),
        )}

        {visibleSeasons.length ===
        0 ? (
          <FcPanel className="p-10 text-center text-sm text-[var(--theme-text-secondary)]">
            {seasons.length === 0
              ? 'No FC Arena Ballon seasons have been created yet.'
              : 'No seasons match this archive filter.'}
          </FcPanel>
        ) : null}
      </section>

      {error ? (
        <FcPanel className="flex flex-wrap items-center justify-between gap-3 border-[var(--theme-danger)]/40 bg-[var(--theme-danger-soft)] p-5 text-sm font-medium text-[var(--theme-danger)]">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setRetryCount((c) => c + 1)}
            className="theme-secondary-button min-h-10 rounded-xl border px-4 text-xs font-bold"
          >
            Retry
          </button>
        </FcPanel>
      ) : null}
    </SecondaryFeaturePage>
  );
}
