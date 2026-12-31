'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import { FcIcon } from '@/components/fc/fc-icons';

type PredictionPick = 'HOME' | 'DRAW' | 'AWAY';

interface BountyRow {
  key: string;
  title: string;
  description: string;
  target: number;
  progress: number;
  rewardCoins: number;
  href: string;
  completed: boolean;
  claimed: boolean;
  canClaim: boolean;
}

interface BountiesPayload {
  weekKey: string;
  resetsAt: string;
  balance: number;
  bounties: BountyRow[];
}

interface UpcomingPrediction {
  matchId: string;
  tournamentName: string;
  roundName: string | null;
  scheduledAt: string | null;
  homeName: string;
  awayName: string;
  myPick: PredictionPick | null;
  rewardCoins: number;
  summary: { total: number; home: number; draw: number; away: number };
}

interface LeaderRow {
  rank: number;
  userId: string;
  name: string;
  won: number;
  total: number;
  coins: number;
  accuracy: number;
}

interface LeaderboardPayload {
  rewardCoins: number;
  leaders: LeaderRow[];
  mine: { rank: number | null; won: number; total: number; coins: number; accuracy: number; pending: number };
}

export function WeeklyBountiesPanel() {
  const [bounties, setBounties] = useState<BountiesPayload | null>(null);
  const [upcoming, setUpcoming] = useState<UpcomingPrediction[]>([]);
  const [board, setBoard] = useState<LeaderboardPayload | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [bRes, uRes, lRes] = await Promise.all([
        authenticatedRequest<{ success: true; data: BountiesPayload }>('/experience/bounties'),
        authenticatedRequest<{ success: true; data: { items: UpcomingPrediction[] } }>('/matches/predictions/upcoming'),
        authenticatedRequest<{ success: true; data: LeaderboardPayload }>('/matches/predictions/leaderboard'),
      ]);
      setBounties(bRes.data);
      setUpcoming(uRes.data.items);
      setBoard(lRes.data);
      setError('');
    } catch {
      setError('Unable to load bounties and predictions right now.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function claimBounty(key: string) {
    if (busyKey) return;
    setBusyKey(key);
    setNotice('');
    setError('');
    try {
      const res = await authenticatedRequest<{ success: true; data: { rewardCoins: number; balance: number } }>(
        `/experience/bounties/${encodeURIComponent(key)}/claim`,
        { method: 'POST' },
      );
      setNotice(`+${res.data.rewardCoins} Arena Coins claimed! Wallet balance: ${res.data.balance}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to claim bounty.');
    } finally {
      setBusyKey(null);
    }
  }

  async function quickPick(matchId: string, pick: PredictionPick) {
    if (busyKey) return;
    setBusyKey(`${matchId}:${pick}`);
    setNotice('');
    setError('');
    try {
      await authenticatedRequest(`/matches/${encodeURIComponent(matchId)}/prediction`, {
        method: 'POST',
        body: JSON.stringify({ pick }),
      });
      setNotice('Prediction saved! Coins credit automatically once verified.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save prediction.');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-4">
      <section
        id="bounties"
        className="theme-card scroll-mt-24 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4 sm:p-5"
        aria-label="Weekly coin bounties"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-sky-400/25 bg-sky-500/10 text-[var(--theme-primary)]">
              <FcIcon name="trophy" size={16} />
            </span>
            <div>
              <h2 className="theme-text text-base font-black tracking-tight">Weekly Coin Bounties</h2>
              <p className="theme-muted text-xs">
                Verified challenges · resets Mondays (IST)
              </p>
            </div>
          </div>
          {bounties ? (
            <span className="rounded-full border border-sky-400/30 bg-sky-500/10 px-3 py-1 text-xs font-black text-[var(--theme-primary)]">
              {bounties.balance} Coins
            </span>
          ) : null}
        </div>

        {notice ? <p className="mt-3 rounded-xl border border-[var(--theme-success)]/35 bg-[var(--theme-success-soft)] px-3 py-2 text-xs font-semibold text-[var(--theme-success)]" role="status">{notice}</p> : null}
        {error ? <p className="mt-3 rounded-xl border border-[var(--theme-danger)]/35 bg-[var(--theme-danger-soft)] px-3 py-2 text-xs font-semibold text-[var(--theme-danger)]" role="alert">{error}</p> : null}

        <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
          {(bounties?.bounties ?? []).map((b) => {
            const pct = b.target > 0 ? Math.min(100, Math.round((b.progress / b.target) * 100)) : 0;
            return (
              <article
                key={b.key}
                className="flex flex-col justify-between rounded-xl border border-[var(--theme-border)] bg-[var(--theme-background)] p-3.5"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="theme-text text-sm font-black leading-snug">{b.title}</h3>
                    <span className="shrink-0 rounded-md bg-[var(--theme-primary-soft)] px-2 py-0.5 text-[11px] font-black text-[var(--theme-primary)]">
                      +{b.rewardCoins}
                    </span>
                  </div>
                  <p className="theme-muted mt-1 text-[11px] leading-relaxed">{b.description}</p>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[var(--theme-border)]">
                    <div
                      className={`h-full transition-all ${b.completed ? 'bg-[var(--theme-success)]' : 'bg-[var(--theme-primary)]'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="theme-muted mt-1 text-[11px] font-bold">
                    {b.progress} / {b.target} completed
                  </p>
                </div>
                <div className="mt-3">
                  {b.claimed ? (
                    <span className="inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-[var(--theme-success)]/35 bg-[var(--theme-success-soft)] text-xs font-bold text-[var(--theme-success)]">
                      Claimed
                    </span>
                  ) : b.canClaim ? (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void claimBounty(b.key)}
                      className="theme-primary-button inline-flex min-h-10 w-full items-center justify-center rounded-lg text-xs font-black"
                    >
                      {busyKey === b.key ? 'Claiming…' : `Claim +${b.rewardCoins} Coins`}
                    </button>
                  ) : (
                    <Link
                      href={b.href}
                      className="inline-flex min-h-9 w-full items-center justify-center rounded-lg border border-[var(--theme-border)] text-xs font-bold text-[var(--theme-primary)] hover:bg-[var(--theme-primary-soft)]"
                    >
                      Go
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section
        id="predictions"
        className="theme-card scroll-mt-24 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4 sm:p-5"
        aria-label="Match predictions"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--theme-primary)]/25 bg-[var(--theme-primary-soft)] text-[var(--theme-primary)]">
              <FcIcon name="sparkle" size={16} />
            </span>
            <div>
              <h2 className="theme-text text-base font-black tracking-tight">Match Pick&apos;em</h2>
              <p className="theme-muted text-xs">
                Predict winners before kickoff/result · +{board?.rewardCoins ?? 25} Coins per hit
              </p>
            </div>
          </div>
          {board ? (
            <span className="rounded-full border border-[var(--theme-primary)]/25 bg-[var(--theme-primary-soft)] px-3 py-1 text-[11px] font-bold text-[var(--theme-primary)]">
              {board.mine.won}/{board.mine.total} hit · {board.mine.pending} open
            </span>
          ) : null}
        </div>

        {upcoming.length > 0 ? (
          <div className="mt-3 space-y-2.5">
            {upcoming.slice(0, 5).map((m) => (
              <div
                key={m.matchId}
                className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-background)] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <Link href={`/matches/${m.matchId}`} className="theme-text truncate text-xs font-black hover:text-[var(--theme-primary)]">
                    {m.homeName} vs {m.awayName}
                  </Link>
                  <span className="theme-muted shrink-0 text-[11px] font-semibold">
                    {m.tournamentName}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-1.5">
                  {(['HOME', 'DRAW', 'AWAY'] as const).map((pick) => {
                    const active = m.myPick === pick;
                    const label = pick === 'HOME' ? m.homeName : pick === 'AWAY' ? m.awayName : 'Draw';
                    return (
                      <button
                        key={pick}
                        type="button"
                        disabled={busyKey !== null}
                        aria-pressed={active}
                        onClick={() => void quickPick(m.matchId, pick)}
                        className={`min-h-9 truncate rounded-lg border px-2 text-[11px] font-bold transition ${
                          active
                            ? 'border-[var(--theme-primary)] bg-[var(--theme-primary)] text-[var(--theme-on-primary)]'
                            : 'border-[var(--theme-border)] bg-[var(--theme-surface)] text-[var(--theme-text-secondary)] hover:border-[var(--theme-primary)]'
                        }`}
                      >
                        {busyKey === `${m.matchId}:${pick}` ? '…' : label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="theme-muted mt-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-background)] p-3 text-xs">
            No open spectator matches right now. Check back when new fixtures are scheduled.
          </p>
        )}

        {board && board.leaders.length > 0 ? (
          <div className="mt-4">
            <h3 className="theme-muted mb-2 text-[11px] font-black uppercase tracking-[0.12em]">
              Top Predictors
            </h3>
            <div className="divide-y divide-[var(--theme-border)] rounded-xl border border-[var(--theme-border)] bg-[var(--theme-background)]">
              {board.leaders.slice(0, 5).map((row) => (
                <div key={row.userId} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-5 shrink-0 font-black text-[var(--theme-primary)]">#{row.rank}</span>
                    <span className="theme-text truncate font-bold">{row.name}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="theme-muted font-semibold">{row.won}/{row.total} ({row.accuracy}%)</span>
                    <span className="font-black text-[var(--theme-primary)]">+{row.coins}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
