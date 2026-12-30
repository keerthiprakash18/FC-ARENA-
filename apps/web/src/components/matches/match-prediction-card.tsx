'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import { FcIcon } from '@/components/fc/fc-icons';

type PredictionPick = 'HOME' | 'DRAW' | 'AWAY';

interface PredictionState {
  matchId: string;
  homeName: string;
  awayName: string;
  tournamentName: string;
  scheduledAt: string | null;
  rewardCoins: number;
  locked: boolean;
  canPredict: boolean;
  lockReason: string | null;
  myPick: {
    pick: PredictionPick;
    status: 'PENDING' | 'WON' | 'LOST' | 'VOID';
    rewardCoins: number;
    settledAt: string | null;
  } | null;
  summary: {
    total: number;
    home: number;
    draw: number;
    away: number;
  };
}

function pct(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

export function MatchPredictionCard({
  matchId,
  refreshKey = 0,
}: {
  matchId: string;
  refreshKey?: number;
}) {
  const [state, setState] = useState<PredictionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<PredictionPick | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await authenticatedRequest<{ success: true; data: PredictionState }>(
        `/matches/${encodeURIComponent(matchId)}/prediction`,
      );
      setState(res.data);
      setError('');
    } catch {
      setState(null);
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function submitPick(pick: PredictionPick) {
    if (!state || !state.canPredict || saving) return;
    setSaving(pick);
    setError('');
    setFeedback('');
    try {
      const res = await authenticatedRequest<{ success: true; data: PredictionState }>(
        `/matches/${encodeURIComponent(matchId)}/prediction`,
        {
          method: 'POST',
          body: JSON.stringify({ pick }),
        },
      );
      setState(res.data);
      setFeedback(`Prediction locked: ${pick === 'HOME' ? res.data.homeName : pick === 'AWAY' ? res.data.awayName : 'Draw'}. Win +${res.data.rewardCoins} Arena Coins!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save prediction.');
    } finally {
      setSaving(null);
    }
  }

  if (loading || !state) return null;

  const { summary, myPick } = state;
  const homePct = pct(summary.home, summary.total);
  const drawPct = pct(summary.draw, summary.total);
  const awayPct = pct(summary.away, summary.total);

  return (
    <section
      className="theme-card rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4 sm:p-5"
      aria-label="Match prediction"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/12 text-sky-600 dark:text-sky-300">
            <FcIcon name="sparkle" size={16} />
          </span>
          <div>
            <h2 className="theme-text text-sm font-black tracking-tight">Pick&apos;em Prediction</h2>
            <p className="theme-muted text-[11px]">
              Correct pick earns <span className="font-bold text-[var(--theme-primary)]">+{state.rewardCoins} Coins</span>
            </p>
          </div>
        </div>
        <Link
          href="/experience#predictions"
          className="inline-flex min-h-9 items-center rounded-lg border border-[var(--theme-border)] px-2.5 text-[11px] font-bold text-sky-700 transition hover:bg-[var(--theme-surface)] dark:text-sky-300"
        >
          Leaderboard
        </Link>
      </div>

      {myPick?.status === 'WON' ? (
        <p className="mt-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-200" role="status">
          Prediction hit! +{myPick.rewardCoins} Arena Coins credited to your wallet.
        </p>
      ) : myPick?.status === 'LOST' ? (
        <p className="mt-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-background)] px-3 py-2 text-xs font-semibold text-[var(--theme-text-secondary)]" role="status">
          Match finished. Your pick ({myPick.pick}) did not land this time.
        </p>
      ) : state.lockReason === 'PARTICIPANT' ? (
        <p className="mt-3 rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-xs text-[var(--theme-text-secondary)]">
          You&apos;re playing in this match — predictions are open to spectators only.
        </p>
      ) : state.locked ? (
        <p className="mt-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-background)] px-3 py-2 text-xs text-[var(--theme-text-secondary)]">
          Predictions are locked ({state.lockReason === 'RESULT_SUBMITTED' ? 'result awaiting review' : state.lockReason === 'CANCELLED' ? 'match cancelled' : 'match completed'}).
        </p>
      ) : null}

      <div className="mt-3 grid grid-cols-3 gap-2">
        {(
          [
            { key: 'HOME' as const, label: state.homeName, share: homePct, count: summary.home },
            { key: 'DRAW' as const, label: 'Draw', share: drawPct, count: summary.draw },
            { key: 'AWAY' as const, label: state.awayName, share: awayPct, count: summary.away },
          ]
        ).map((opt) => {
          const selected = myPick?.pick === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              disabled={!state.canPredict || saving !== null}
              aria-pressed={selected}
              onClick={() => void submitPick(opt.key)}
              className={`flex min-h-[54px] flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition ${
                selected
                  ? 'border-sky-500 bg-sky-600 text-white shadow-[0_0_0_1px_rgba(56,189,248,0.35)] dark:border-sky-400 dark:bg-sky-500/20 dark:text-[#e0f2fe]'
                  : 'border-[var(--theme-border)] bg-[var(--theme-background)] text-[var(--theme-text)] hover:border-sky-400/50'
              } disabled:cursor-not-allowed disabled:opacity-70`}
            >
              <span className="max-w-full truncate text-[11px] font-black">{saving === opt.key ? 'Saving…' : opt.label}</span>
              <span className="theme-muted mt-0.5 text-[10px] font-semibold">
                {summary.total > 0 ? `${opt.share}% · ${opt.count}` : opt.key}
              </span>
            </button>
          );
        })}
      </div>

      {summary.total > 0 ? (
        <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden="true">
          <div className="bg-sky-400 transition-all" style={{ width: `${homePct}%` }} />
          <div className="bg-slate-400 transition-all" style={{ width: `${drawPct}%` }} />
          <div className="bg-indigo-400 transition-all" style={{ width: `${awayPct}%` }} />
        </div>
      ) : null}

      {feedback ? <p className="mt-2.5 text-xs font-semibold text-emerald-300" role="status">{feedback}</p> : null}
      {error ? <p className="mt-2.5 text-xs font-semibold text-rose-300" role="alert">{error}</p> : null}
    </section>
  );
}
