'use client';

import { confirmAction } from '@/components/fc/confirmation-provider';
import Link from 'next/link';
import { FcStatusBadge, legFormatLabel } from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import { formatFixtureDateLong } from '@/lib/matchday-dates';
import { FixtureTeamButton } from './fixture-team-button';
import {
  useEffect,
  useState,
} from 'react';
import type {
  FormEvent,
} from 'react';
import {
  authenticatedRequest,
} from '@/lib/auth-client';

import type { FixtureEntryForUi, FixtureForUi } from '../../lib/fixture-types.js';
export type { FixtureEntryForUi, FixtureForUi } from '../../lib/fixture-types.js';

interface FixtureCardProps {
  fixture: FixtureForUi;
  isAdmin: boolean;
  onChanged: () => Promise<void>;
}

function entryName(
  entry:
    | FixtureEntryForUi
    | null,

  source:
    | {
        fixtureCode: string;
        outcome?: 'WINNER' | 'LOSER';
      }
    | null,
) {
  if (entry) {
    if (entry.entryName) {
      return entry.entryName;
    }

    const names =
      entry.members
        .map(
          (member) =>
            member.inGameName ||
            member.fullName,
        )
        .filter(Boolean);

    if (names.length > 0) {
      return names.join(' + ');
    }
  }

  if (source) {
    return `${source.outcome === 'LOSER' ? 'Loser' : 'Winner'} of ${source.fixtureCode}`;
  }

  return 'TBD';
}

function toLocalDateInput(
  iso: string | null,
) {
  if (!iso) {
    return '';
  }

  const date =
    new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function FixtureCard({
  fixture,
  isAdmin,
  onChanged,
}: FixtureCardProps) {
  const [
    scheduledAt,
    setScheduledAt,
  ] = useState(
    toLocalDateInput(
      fixture.scheduledAt,
    ),
  );

  const [venue, setVenue] =
    useState(
      fixture.venue ?? '',
    );

  const [
    matchday,
    setMatchday,
  ] = useState(
    fixture.matchday
      ? String(
          fixture.matchday,
        )
      : '',
  );

  const [
    roundNumber,
    setRoundNumber,
  ] = useState(
    String(
      fixture.roundNumber,
    ),
  );

  const [
    roundName,
    setRoundName,
  ] = useState(
    fixture.roundName,
  );

  const [busy, setBusy] =
    useState(false);

  const [error, setError] =
    useState('');

  const [savedNotice, setSavedNotice] =
    useState('');

  useEffect(() => {
    setScheduledAt(
      toLocalDateInput(
        fixture.scheduledAt,
      ),
    );

    setVenue(
      fixture.venue ?? '',
    );

    setMatchday(
      fixture.matchday
        ? String(
            fixture.matchday,
          )
        : '',
    );

    setRoundNumber(
      String(
        fixture.roundNumber,
      ),
    );

    setRoundName(
      fixture.roundName,
    );
  }, [fixture]);

  async function saveSchedule(
    event:
      FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (!scheduledAt) {
      setError(
        'Select a match date.',
      );
      return;
    }

    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(scheduledAt)
      ? new Date(`${scheduledAt}T12:00:00`)
      : new Date(scheduledAt);
    if (Number.isNaN(parsedDate.getTime())) {
      setError('Select a valid match date.');
      return;
    }

    setBusy(true);
    setError('');
    setSavedNotice('');

    try {
      await authenticatedRequest(
        `/fixtures/${fixture.id}/schedule`,
        {
          method: 'POST',

          body:
            JSON.stringify({
              scheduledAt:
                parsedDate.toISOString(),

              venue:
                venue || undefined,

              matchday:
                matchday
                  ? Number(
                      matchday,
                    )
                  : undefined,

              roundNumber:
                roundNumber
                  ? Number(
                      roundNumber,
                    )
                  : undefined,

              roundName:
                roundName ||
                undefined,
            }),
        },
      );

      setSavedNotice('Schedule saved.');
      await onChanged();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to schedule fixture.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function action(
    type:
      | 'postpone'
      | 'cancel',
  ) {
    const confirmed =
      (await confirmAction(
        { title: type === 'cancel' ? 'Cancel fixture?' : 'Postpone fixture?', description: `${type === 'cancel' ? 'Cancel' : 'Postpone'} ${entryName(fixture.home, fixture.homeSource)} vs ${entryName(fixture.away, fixture.awaySource)}? This changes the fixture status.`, confirmLabel: type === 'cancel' ? 'Cancel fixture' : 'Postpone fixture', destructive: type === 'cancel' },
      ));

    if (!confirmed) {
      return;
    }

    setBusy(true);
    setError('');

    try {
      await authenticatedRequest(
        `/fixtures/${fixture.id}/${type}`,
        {
          method: 'POST',
        },
      );

      await onChanged();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `Unable to ${type} fixture.`,
      );
    } finally {
      setBusy(false);
    }
  }

  const home =
    entryName(
      fixture.home,
      fixture.homeSource,
    );

  const away =
    entryName(
      fixture.away,
      fixture.awaySource,
    );

  return (
    <article className="theme-panel fc-fixture-card rounded-2xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-[10px] theme-muted">
            {
              fixture.fixtureCode
            }
          </p>

          {fixture.match?.matchCode ? (
            <p className="mt-1 font-mono text-xs font-bold text-sky-400">
              {
                fixture.match
                  .matchCode
              }
            </p>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {fixture.group ? (
            <span className="rounded-full bg-sky-500/12 px-3 py-1 text-[10px] font-black text-sky-700 dark:text-[#7dd3fc]">
              {fixture.group.name}
            </span>
          ) : null}

          {(() => {
            const effectiveStatus = fixture.match?.status === 'LIVE' || fixture.status === 'LIVE'
              ? 'LIVE'
              : fixture.match?.status === 'COMPLETED' || fixture.status === 'COMPLETED'
                ? 'COMPLETED'
                : fixture.status;
            return <FcStatusBadge label={effectiveStatus} tone={effectiveStatus === 'LIVE' ? 'red' : effectiveStatus === 'COMPLETED' ? 'emerald' : effectiveStatus === 'CANCELLED' ? 'red' : 'cyan'} />;
          })()}
        </div>
      </div>

      <p className="fc-fixture-meta mt-3">{legFormatLabel(fixture.legType, fixture.competitionFormat)} · {fixture.roundName}</p>

      <div className="mt-5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
        <FixtureTeamButton entry={fixture.home} name={home} fixtureId={fixture.id} side="HOME" stacked />

        <span className="rounded-full border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-3 py-2 text-xs font-black text-[var(--theme-text-secondary)]">
          VS
        </span>

        <FixtureTeamButton entry={fixture.away} name={away} fixtureId={fixture.id} side="AWAY" stacked />
      </div>

      <div className="fc-fixture-score mt-5" data-incomplete={!fixture.match?.confirmedResult ? 'true' : 'false'}>
        {fixture.match?.confirmedResult ? (
          <strong>
            {fixture.match.officialScore?.hasGoalAdjustment
              ? `${fixture.match.officialScore.homeScore} – ${fixture.match.officialScore.awayScore}`
              : `${fixture.match.confirmedResult.homeScore} – ${fixture.match.confirmedResult.awayScore}`}
          </strong>
        ) : (
          <strong>—</strong>
        )}
        <span>
          {fixture.match?.officialScore?.hasGoalAdjustment
            ? `Official score · On-pitch ${fixture.match.officialScore.rawHomeScore}–${fixture.match.officialScore.rawAwayScore}`
            : fixture.match?.officialScore?.hasAdjustment
              ? 'Confirmed score · Penalty active'
              : fixture.match?.confirmedResult
                ? 'Confirmed score'
                : fixture.status === 'COMPLETED'
                  ? 'Completed · result pending'
                  : 'Result not submitted'}
        </span>
      </div>

      <div className="mt-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)]/60 px-4 py-3 text-center">
        {fixture.scheduledAt ? (
          <p className="inline-flex flex-wrap items-center justify-center gap-1.5 text-sm font-bold tabular-nums">
            <FcIcon name="calendar" size={14} />
            <span>{formatFixtureDateLong(fixture.scheduledAt)}</span>
          </p>
        ) : (
          <p className="text-sm font-semibold theme-muted">Date not scheduled</p>
        )}

        <p className="mt-1 text-xs theme-muted">
          {fixture.venue ||
            'Venue not assigned'}
        </p>
      </div>

      {fixture.match?.id ? (
        <Link
          href={`/matches/${fixture.match.id}`}
          className="theme-secondary-button mt-4 flex min-h-11 items-center justify-center rounded-xl border px-4 text-sm font-semibold"
        >
          Open Match Room
        </Link>
      ) : null}

      {isAdmin &&
      fixture.status !==
        'COMPLETED' &&
      fixture.status !==
        'CANCELLED' ? (
        <details className="mt-4"><summary className="min-h-11 cursor-pointer font-semibold">Manage fixture</summary><form
          onSubmit={
            saveSchedule
          }
          className="mt-5 grid gap-3 border-t border-[var(--theme-border)] pt-5"
        >
          <p className="text-xs font-black uppercase tracking-[0.16em] text-[var(--theme-text-secondary)]">
            Admin Scheduling
          </p>

          <label className="fc-field-label">Match date
<input
            type="date"
            value={scheduledAt}
            onChange={(event) =>
              setScheduledAt(
                event.target.value,
              )
            }
            required
            className="theme-input min-h-11 rounded-xl border px-3 py-2 text-sm"
          />
</label>

          <label className="fc-field-label">Venue / Lobby / Server
<input
            value={venue}
            onChange={(event) =>
              setVenue(
                event.target.value,
              )
            }
            placeholder="Venue / Lobby / Server"
            className="theme-input min-h-11 rounded-xl border px-3 py-2 text-sm"
          />
</label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="fc-field-label">Matchday
<input
              value={matchday}
              onChange={(event) =>
                setMatchday(
                  event.target.value,
                )
              }
              type="number"
              min="1"
              placeholder="Matchday"
              className="theme-input min-h-11 min-w-0 rounded-xl border px-3 py-2 text-sm"
            />
</label>

            <label className="fc-field-label">Round number
<input
              value={roundNumber}
              onChange={(event) =>
                setRoundNumber(
                  event.target.value,
                )
              }
              type="number"
              min="1"
              placeholder="Round"
              className="theme-input min-h-11 min-w-0 rounded-xl border px-3 py-2 text-sm"
            />
</label>

            <label className="fc-field-label">Round name
<input
              value={roundName}
              onChange={(event) =>
                setRoundName(
                  event.target.value,
                )
              }
              placeholder="Round Name"
              className="theme-input min-h-11 min-w-0 rounded-xl border px-3 py-2 text-sm"
            />
</label>
          </div>

          {error ? (
            <p role="alert" className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300">
              {error}
            </p>
          ) : savedNotice ? (
            <p role="status" className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              {savedNotice}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy}
              className="theme-primary-button min-h-11 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              {busy ? 'Saving...' : fixture.scheduledAt
                ? 'Reschedule'
                : 'Schedule'}
            </button>

            {fixture.scheduledAt ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void action(
                    'postpone',
                  )
                }
                className="rounded-xl border border-sky-400/20 px-4 py-2 text-sm font-bold text-[var(--theme-primary)]"
              >
                Postpone
              </button>
            ) : null}

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void action(
                  'cancel',
                )
              }
              className="rounded-xl border border-red-400/20 px-4 py-2 text-sm font-bold text-red-300"
            >
              Cancel
            </button>
          </div>
        </form></details>
      ) : null}
    </article>
  );
}
