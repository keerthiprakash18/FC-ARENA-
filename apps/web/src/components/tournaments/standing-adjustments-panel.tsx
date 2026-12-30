'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import { ApiError } from '@/lib/api';

interface AdjustmentEntryOption {
  registrationId: string;
  entryName: string;
}

interface StandingAdjustmentItem {
  id: string;
  registrationId: string;
  matchId?: string | null;
  match?: {
    id: string;
    matchCode: string | null;
    fixtureCode: string;
    roundName: string;
    matchday: number | null;
  } | null;
  entryName: string;
  pointsDelta: number;
  goalsForDelta: number;
  goalsAgainstDelta: number;
  labels: string[];
  reason: string;
  issuedAt: string;
  issuedBy: { id: string; fullName: string };
  revokedAt: string | null;
  revokedBy: { id: string; fullName: string } | null;
  revocationNote: string | null;
}

type PresetMode = 'POINTS_PENALTY' | 'GOAL_PENALTY' | 'GOALS_AGAINST_PENALTY' | 'CUSTOM';

export function StandingAdjustmentsPanel({
  tournamentId,
  matchId,
  matchLabel,
  matchScore,
  entries,
  onChanged,
}: {
  tournamentId: string;
  matchId?: string;
  matchLabel?: string;
  matchScore?: { homeScore: number; awayScore: number; homeRegistrationId: string; awayRegistrationId: string };
  entries: AdjustmentEntryOption[];
  onChanged: () => Promise<void> | void;
}) {
  const [canManage, setCanManage] = useState(false);
  const [adjustments, setAdjustments] = useState<StandingAdjustmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [preset, setPreset] = useState<PresetMode>('POINTS_PENALTY');
  const [registrationId, setRegistrationId] = useState('');
  const [amount, setAmount] = useState('3');
  const [customPoints, setCustomPoints] = useState('0');
  const [customGF, setCustomGF] = useState('0');
  const [customGA, setCustomGA] = useState('0');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeNote, setRevokeNote] = useState('');

  const loadAdjustments = useCallback(async () => {
    try {
      const query = matchId ? `?matchId=${encodeURIComponent(matchId)}` : '';
      const res = await authenticatedRequest<{
        success: true;
        data: { canManage: boolean; adjustments: StandingAdjustmentItem[] };
        error: null;
      }>(`/tournaments/${tournamentId}/standings/adjustments${query}`);
      setCanManage(Boolean(res.data.canManage));
      setAdjustments(res.data.adjustments ?? []);
    } catch {
      // Keep standings page usable even if adjustments endpoint fails transiently.
    } finally {
      setLoading(false);
    }
  }, [tournamentId, matchId]);

  useEffect(() => {
    void loadAdjustments();
  }, [loadAdjustments]);

  useEffect(() => {
    if (!registrationId && entries.length > 0) {
      setRegistrationId(entries[0].registrationId);
    }
  }, [entries, registrationId]);

  const computeDeltas = () => {
    const parsedAmount = Math.abs(Math.trunc(Number(amount) || 0));
    if (preset === 'POINTS_PENALTY') {
      return { pointsDelta: -parsedAmount, goalsForDelta: 0, goalsAgainstDelta: 0 };
    }
    if (preset === 'GOAL_PENALTY') {
      return { pointsDelta: 0, goalsForDelta: -parsedAmount, goalsAgainstDelta: 0 };
    }
    if (preset === 'GOALS_AGAINST_PENALTY') {
      return { pointsDelta: 0, goalsForDelta: 0, goalsAgainstDelta: parsedAmount };
    }
    return {
      pointsDelta: Math.trunc(Number(customPoints) || 0),
      goalsForDelta: Math.trunc(Number(customGF) || 0),
      goalsAgainstDelta: Math.trunc(Number(customGA) || 0),
    };
  };

  const deltas = computeDeltas();
  const previewLabels: string[] = [];
  if (deltas.pointsDelta !== 0) previewLabels.push(`${deltas.pointsDelta > 0 ? '+' : ''}${deltas.pointsDelta} pts`);
  if (deltas.goalsForDelta !== 0) previewLabels.push(`${deltas.goalsForDelta > 0 ? '+' : ''}${deltas.goalsForDelta} GF`);
  if (deltas.goalsAgainstDelta !== 0) previewLabels.push(`${deltas.goalsAgainstDelta > 0 ? '+' : ''}${deltas.goalsAgainstDelta} GA`);
  const scorePreview =
    matchScore && (deltas.goalsForDelta !== 0 || deltas.goalsAgainstDelta !== 0) && registrationId
      ? (() => {
          const isHome = registrationId === matchScore.homeRegistrationId;
          const nextHome = Math.max(0, matchScore.homeScore + (isHome ? deltas.goalsForDelta : deltas.goalsAgainstDelta));
          const nextAway = Math.max(0, matchScore.awayScore + (isHome ? deltas.goalsAgainstDelta : deltas.goalsForDelta));
          return `${matchScore.homeScore}–${matchScore.awayScore} → ${nextHome}–${nextAway}`;
        })()
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!registrationId) {
      setError('Select a team or entry first.');
      return;
    }
    if (previewLabels.length === 0) {
      setError('Enter a non-zero points or goal penalty.');
      return;
    }
    if (reason.trim().length < 3) {
      setError('Enter a short reason (at least 3 characters).');
      return;
    }
    setSubmitting(true);
    try {
      await authenticatedRequest(`/tournaments/${tournamentId}/standings/adjustments`, {
        method: 'POST',
        body: JSON.stringify({
          registrationId,
          ...(matchId ? { matchId } : {}),
          ...deltas,
          reason: reason.trim(),
        }),
      });
      setReason('');
      setMessage(matchId ? 'Match penalty applied. Official match score and standings recalculated.' : 'Standings adjustment applied.');
      await Promise.all([loadAdjustments(), onChanged()]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to apply standing adjustment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (adjustmentId: string) => {
    setError('');
    setMessage('');
    if (revokeNote.trim().length < 3) {
      setError('Enter a short revocation note (at least 3 characters).');
      return;
    }
    setSubmitting(true);
    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/standings/adjustments/${adjustmentId}/revoke`,
        {
          method: 'POST',
          body: JSON.stringify({ note: revokeNote.trim() }),
        },
      );
      setRevokingId(null);
      setRevokeNote('');
      setMessage('Adjustment revoked and standings recalculated.');
      await Promise.all([loadAdjustments(), onChanged()]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to revoke standing adjustment.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeAdjustments = adjustments.filter(item => !item.revokedAt);
  if (loading || (!canManage && activeAdjustments.length === 0)) {
    return null;
  }

  return (
    <section
      aria-labelledby="standing-penalties-heading"
      className="theme-panel space-y-4 rounded-[24px] border border-[var(--theme-border)] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="theme-text-link text-[10px] font-black uppercase tracking-[0.18em]">
            {matchId ? (canManage ? 'Match Penalty Control' : 'Match Penalty Notice') : (canManage ? 'Admin Controls' : 'Official Table Notes')}
          </p>
          <h2 id="standing-penalties-heading" className="theme-text mt-1 text-lg font-black">
            {matchId ? `Match Penalties${matchLabel ? ` · ${matchLabel}` : ''}` : 'Penalties & Adjustments'}
          </h2>
          <p className="theme-muted mt-1 max-w-2xl text-xs leading-5">
            {matchId
              ? 'Goal adjustments linked to this match update this match\'s official score (and recalculate team W/D/L, GF, GA, GD & points in standings). On-pitch submission history and personal player stats stay unchanged.'
              : 'Overall penalties adjust the standings table totals. To adjust a specific match\'s scoreline, open that match and use Match Penalties.'}
          </p>
        </div>
        {activeAdjustments.length > 0 ? (
          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-bold text-amber-700 dark:text-[var(--theme-primary)]">
            {activeAdjustments.length} Active
          </span>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          {message}
        </p>
      ) : null}

      {canManage && entries.length > 0 ? (
        <form onSubmit={handleSubmit} className="space-y-3 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-3.5 sm:p-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Penalty type">
            {([
              ['POINTS_PENALTY', 'Points penalty'],
              ['GOAL_PENALTY', 'Goal penalty (-GF)'],
              ['GOALS_AGAINST_PENALTY', 'Goals against (+GA)'],
              ['CUSTOM', 'Custom'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPreset(key)}
                className={`min-h-10 rounded-xl border px-2.5 py-2 text-xs font-bold transition ${
                  preset === key
                    ? 'border-[var(--theme-accent,#38bdf8)] bg-sky-500/15 text-sky-700 dark:text-sky-200'
                    : 'theme-text border-[var(--theme-border)] bg-transparent hover:bg-white/5'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-semibold">
              <span className="theme-muted">Team / Entry</span>
              <select
                value={registrationId}
                onChange={e => setRegistrationId(e.target.value)}
                className="theme-text min-h-11 w-full rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] px-3 text-sm"
              >
                {entries.map(entry => (
                  <option key={entry.registrationId} value={entry.registrationId}>
                    {entry.entryName}
                  </option>
                ))}
              </select>
            </label>

            {preset === 'CUSTOM' ? (
              <div className="grid grid-cols-3 gap-2">
                <label className="block space-y-1 text-xs font-semibold">
                  <span className="theme-muted">Pts Δ</span>
                  <input
                    type="number"
                    min={-100}
                    max={100}
                    value={customPoints}
                    onChange={e => setCustomPoints(e.target.value)}
                    className="theme-text min-h-11 w-full rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] px-2.5 text-sm tabular-nums"
                  />
                </label>
                <label className="block space-y-1 text-xs font-semibold">
                  <span className="theme-muted">GF Δ</span>
                  <input
                    type="number"
                    min={-100}
                    max={100}
                    value={customGF}
                    onChange={e => setCustomGF(e.target.value)}
                    className="theme-text min-h-11 w-full rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] px-2.5 text-sm tabular-nums"
                  />
                </label>
                <label className="block space-y-1 text-xs font-semibold">
                  <span className="theme-muted">GA Δ</span>
                  <input
                    type="number"
                    min={-100}
                    max={100}
                    value={customGA}
                    onChange={e => setCustomGA(e.target.value)}
                    className="theme-text min-h-11 w-full rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] px-2.5 text-sm tabular-nums"
                  />
                </label>
              </div>
            ) : (
              <label className="block space-y-1 text-xs font-semibold">
                <span className="theme-muted">
                  {preset === 'POINTS_PENALTY'
                    ? 'Points to deduct'
                    : preset === 'GOAL_PENALTY'
                      ? 'Goals to deduct (GF)'
                      : 'Penalty goals conceded (GA)'}
                </span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                  className="theme-text min-h-11 w-full rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] px-3 text-sm tabular-nums"
                />
              </label>
            )}
          </div>
          {scorePreview ? (
            <p className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-[var(--theme-primary)]">
              Match official score preview: <span className="font-black tabular-nums">{scorePreview}</span> (clamped at 0; updates team W/D/L &amp; standings)
            </p>
          ) : null}

          <label className="block space-y-1 text-xs font-semibold">
            <span className="theme-muted">Reason (required, shown in audit log)</span>
            <input
              type="text"
              maxLength={500}
              placeholder="e.g. Late lineup submission / rule violation"
              value={reason}
              onChange={e => setReason(e.target.value)}
              className="theme-text min-h-11 w-full rounded-xl border border-[var(--theme-border)] bg-[var(--theme-bg)] px-3 text-sm"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="theme-muted text-xs">
              Preview:{' '}
              <span className="font-bold text-amber-700 dark:text-[var(--theme-primary)]">
                {previewLabels.length > 0 ? previewLabels.join(' · ') : 'No change'}
              </span>
            </p>
            <button
              type="submit"
              disabled={submitting || previewLabels.length === 0}
              className="min-h-11 rounded-xl bg-sky-500 px-4 py-2 text-sm font-black text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
            >
              {submitting ? 'Applying...' : 'Apply adjustment'}
            </button>
          </div>
        </form>
      ) : null}

      {adjustments.length > 0 ? (
        <ul className="space-y-2">
          {(canManage ? adjustments : activeAdjustments).map(item => (
            <li
              key={item.id}
              className={`rounded-2xl border p-3 text-xs ${
                item.revokedAt
                  ? 'border-[var(--theme-border)] opacity-60'
                  : 'border-sky-500/25 bg-sky-500/[0.04]'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="theme-text font-black">{item.entryName}</span>
                    {!matchId && item.match ? (
                      <Link
                        href={`/matches/${item.match.id}`}
                        className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-700 hover:underline dark:text-sky-300"
                      >
                        Match: {item.match.matchCode || item.match.fixtureCode}
                      </Link>
                    ) : !matchId ? (
                      <span className="rounded-full border border-[var(--theme-border)] px-2 py-0.5 text-[10px] font-semibold opacity-75">
                        Overall
                      </span>
                    ) : null}
                    {item.labels.map(label => (
                      <span
                        key={label}
                        className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-[var(--theme-primary)]"
                      >
                        {label}
                      </span>
                    ))}
                    {item.revokedAt ? (
                      <span className="rounded-full border border-[var(--theme-border)] px-2 py-0.5 text-[10px] font-bold uppercase">
                        Revoked
                      </span>
                    ) : null}
                  </div>
                  <p className="theme-secondary-text leading-5">{item.reason}</p>
                  <p className="theme-muted text-[11px]">
                    Issued by {item.issuedBy.fullName} · {new Date(item.issuedAt).toLocaleDateString()}
                    {item.revokedAt && item.revocationNote ? ` · Revoked: ${item.revocationNote}` : ''}
                  </p>
                </div>

                {canManage && !item.revokedAt ? (
                  revokingId === item.id ? (
                    <div className="flex w-full flex-wrap items-center gap-2 pt-1 sm:w-auto">
                      <input
                        type="text"
                        placeholder="Revocation reason"
                        value={revokeNote}
                        onChange={e => setRevokeNote(e.target.value)}
                        className="theme-text min-h-9 flex-1 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-bg)] px-2.5 text-xs sm:w-48"
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleRevoke(item.id)}
                        className="min-h-9 rounded-lg bg-rose-500 px-3 text-xs font-bold text-white hover:bg-rose-400 disabled:opacity-50"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => { setRevokingId(null); setRevokeNote(''); }}
                        className="theme-muted min-h-9 rounded-lg border border-[var(--theme-border)] px-2.5 text-xs font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => { setRevokingId(item.id); setRevokeNote(''); }}
                      className="min-h-9 rounded-lg border border-rose-500/30 px-3 text-xs font-bold text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
                    >
                      Revoke
                    </button>
                  )
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
