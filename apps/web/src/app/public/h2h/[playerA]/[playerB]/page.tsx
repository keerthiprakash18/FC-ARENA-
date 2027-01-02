'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { H2hAvatar, H2hOpponentPicker } from '@/components/share/h2h-opponent-picker';
import { ApiError, apiRequest } from '@/lib/api';
import { trackGrowthEvent } from '@/lib/growth-attribution';

const ShareCardModal = dynamic(
  () => import('@/components/share/share-card-modal').then((mod) => mod.ShareCardModal),
  { ssr: false },
);

interface H2hMeeting {
  matchId: string;
  tournamentName: string;
  tournamentCode: string;
  roundName: string;
  mode?: string;
  confirmedAt: string;
  scoreA: number;
  scoreB: number;
  winnerCode: string | null;
}

interface H2hTournamentBreakdown {
  tournamentName: string;
  tournamentCode: string;
  matches: number;
  playerAWins: number;
  playerBWins: number;
  draws: number;
  playerAGoals: number;
  playerBGoals: number;
}

interface H2hBiggestWin {
  scoreA: number;
  scoreB: number;
  margin: number;
  roundName: string;
  tournamentName: string;
}

interface H2hPayload {
  playerA: {
    playerCode: string;
    displayName: string;
    profileImageUrl?: string | null;
    isVerified: boolean;
  };
  playerB: {
    playerCode: string;
    displayName: string;
    profileImageUrl?: string | null;
    isVerified: boolean;
  };
  summary: {
    totalMatches: number;
    playerAWins: number;
    playerBWins: number;
    draws: number;
    playerAGoals: number;
    playerBGoals: number;
  };
  insights?: {
    winRateA: number;
    winRateB: number;
    drawRate: number;
    avgGoalsA: number;
    avgGoalsB: number;
    avgTotalGoals: number;
    cleanSheetsA: number;
    cleanSheetsB: number;
    biggestWinA: H2hBiggestWin | null;
    biggestWinB: H2hBiggestWin | null;
    currentStreak: { leader: 'A' | 'B' | 'DRAW' | null; count: number };
    form: Array<'A' | 'B' | 'D'>;
    leader: 'A' | 'B' | 'LEVEL' | null;
  };
  tournaments?: H2hTournamentBreakdown[];
  meetings?: H2hMeeting[];
  recentMeetings: H2hMeeting[];
}

function CompareBarRow({
  label,
  leftDisplay,
  rightDisplay,
  leftValue,
  rightValue,
}: {
  label: string;
  leftDisplay: string;
  rightDisplay: string;
  leftValue: number;
  rightValue: number;
}) {
  const total = Math.max(leftValue + rightValue, 0);
  const leftPct = total > 0 ? Math.round((leftValue / total) * 100) : 50;
  const rightPct = total > 0 ? 100 - leftPct : 50;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3 text-xs sm:text-sm">
        <span className={`font-mono font-black tabular-nums ${leftValue > rightValue ? 'text-emerald-300' : 'text-white'}`}>
          {leftDisplay}
        </span>
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#94a8bd]">
          {label}
        </span>
        <span className={`font-mono font-black tabular-nums ${rightValue > leftValue ? 'text-[#38bdf8]' : 'text-white'}`}>
          {rightDisplay}
        </span>
      </div>
      <div className="flex h-2 w-full gap-1 overflow-hidden rounded-full bg-white/6">
        <div
          className={`h-full rounded-full transition-all ${leftValue >= rightValue && total > 0 ? 'bg-emerald-400' : 'bg-emerald-400/40'}`}
          style={{ width: `${leftPct}%` }}
        />
        <div
          className={`h-full rounded-full transition-all ${rightValue >= leftValue && total > 0 ? 'bg-[#38bdf8]' : 'bg-[#38bdf8]/40'}`}
          style={{ width: `${rightPct}%` }}
        />
      </div>
    </div>
  );
}

export default function PublicH2hPage() {
  const { playerA, playerB } = useParams<{ playerA: string; playerB: string }>();
  const router = useRouter();
  const [data, setData] = useState<H2hPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [showShare, setShowShare] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tournamentFilter, setTournamentFilter] = useState('ALL');
  const [showAllMeetings, setShowAllMeetings] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!playerA || !playerB) return;
    trackGrowthEvent('PUBLIC_H2H_VIEW', `/public/h2h/${playerA}/${playerB}`);
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setErrorCode('');
    setTournamentFilter('ALL');
    setShowAllMeetings(false);

    void apiRequest<{ data: H2hPayload }>(
      `/public/h2h/${encodeURIComponent(playerA)}/${encodeURIComponent(playerB)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setData(res.data);
          setPickerOpen(false);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError) {
          setError(err.message);
          setErrorCode(err.code);
        } else {
          setError('Could not load head-to-head rivalry. Check your connection and retry.');
          setErrorCode('NETWORK_ERROR');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [playerA, playerB, attempt]);

  const navigatePair = useCallback(
    (codeA: string, codeB: string) => {
      router.push(`/public/h2h/${encodeURIComponent(codeA)}/${encodeURIComponent(codeB)}`);
    },
    [router],
  );

  const canonicalA = data?.playerA.playerCode ?? playerA ?? '';
  const canonicalB = data?.playerB.playerCode ?? playerB ?? '';
  const shareUrl = `https://fcarena.in/public/h2h/${encodeURIComponent(canonicalA)}/${encodeURIComponent(canonicalB)}`;

  const allMeetings = useMemo(
    () => (data ? (data.meetings ?? data.recentMeetings) : []),
    [data],
  );

  const filteredMeetings = useMemo(() => {
    if (tournamentFilter === 'ALL') return allMeetings;
    return allMeetings.filter(
      (m) => `${m.tournamentCode}::${m.tournamentName}` === tournamentFilter,
    );
  }, [allMeetings, tournamentFilter]);

  const visibleMeetings = showAllMeetings ? filteredMeetings : filteredMeetings.slice(0, 8);

  const matches = data?.summary.totalMatches ?? 0;
  const winRateA = data?.insights?.winRateA ?? (matches > 0 ? Math.round(((data?.summary.playerAWins ?? 0) / matches) * 100) : 0);
  const winRateB = data?.insights?.winRateB ?? (matches > 0 ? Math.round(((data?.summary.playerBWins ?? 0) / matches) * 100) : 0);
  const drawRate = data?.insights?.drawRate ?? (matches > 0 ? Math.max(0, 100 - winRateA - winRateB) : 0);
  const avgGoalsA = data?.insights?.avgGoalsA ?? (matches > 0 ? Math.round(((data?.summary.playerAGoals ?? 0) / matches) * 10) / 10 : 0);
  const avgGoalsB = data?.insights?.avgGoalsB ?? (matches > 0 ? Math.round(((data?.summary.playerBGoals ?? 0) / matches) * 10) / 10 : 0);
  const avgTotalGoals = data?.insights?.avgTotalGoals ?? (matches > 0 ? Math.round((((data?.summary.playerAGoals ?? 0) + (data?.summary.playerBGoals ?? 0)) / matches) * 10) / 10 : 0);
  const leader = data?.insights?.leader ?? (matches === 0 ? null : (data?.summary.playerAWins ?? 0) > (data?.summary.playerBWins ?? 0) ? 'A' : (data?.summary.playerBWins ?? 0) > (data?.summary.playerAWins ?? 0) ? 'B' : 'LEVEL');
  const form = data?.insights?.form ?? allMeetings.slice(0, 5).map((m) => (m.scoreA > m.scoreB ? 'A' : m.scoreB > m.scoreA ? 'B' : 'D'));

  const streakLabel = useMemo(() => {
    const streak = data?.insights?.currentStreak;
    if (!streak || !streak.leader || streak.count < 2) return null;
    if (streak.leader === 'DRAW') return `${streak.count} draws in a row`;
    const name = streak.leader === 'A' ? data?.playerA.displayName : data?.playerB.displayName;
    return `${name} · ${streak.count}W streak`;
  }, [data]);

  const samePlayer = Boolean(data && data.playerA.playerCode === data.playerB.playerCode);
  const tournaments = data?.tournaments ?? [];

  return (
    <main className="fc-public-home min-h-screen px-4 py-6 text-white sm:px-8 sm:py-8 lg:px-10">
      <div className="mx-auto max-w-4xl space-y-5">
        <header className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href={data ? `/public/players/${encodeURIComponent(data.playerA.playerCode)}` : '/public/tournaments'}
            className="inline-flex min-h-9 items-center self-start text-xs font-bold uppercase tracking-[0.18em] text-[#7dd3fc] hover:text-[#bae6fd]"
          >
            ← {data ? data.playerA.displayName : 'FC ARENA'}
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            {data && !samePlayer ? (
              <button
                type="button"
                onClick={() => navigatePair(data.playerB.playerCode, data.playerA.playerCode)}
                className="min-h-10 rounded-xl border border-white/15 bg-[#081320]/90 px-3 text-xs font-bold text-[#cbd5e1] transition hover:border-[#38bdf8]/50 hover:text-white"
              >
                ⇄ Swap
              </button>
            ) : null}
            {data ? (
              <button
                type="button"
                onClick={() => setPickerOpen((open) => !open)}
                className="min-h-10 rounded-xl border border-[#38bdf8]/40 bg-[#38bdf8]/12 px-3 text-xs font-bold text-[#bae6fd] transition hover:bg-[#38bdf8]/22"
              >
                {pickerOpen ? 'Hide List' : 'Rivals'}
              </button>
            ) : null}
            {data && !samePlayer ? (
              <button
                type="button"
                onClick={() => setShowShare(true)}
                className="min-h-10 rounded-xl bg-[#38bdf8] px-3.5 text-xs font-black uppercase tracking-[0.08em] text-[#050c14] transition hover:bg-[#7dd3fc]"
              >
                Share Card
              </button>
            ) : null}
          </div>
        </header>

        {loading ? (
          <div className="rounded-3xl border border-[#38bdf8]/20 bg-[#081320]/90 p-10 text-center">
            <p className="text-sm font-semibold text-[#bae6fd]">Loading verified Head-to-Head record…</p>
            <div className="mx-auto mt-4 h-2 w-48 overflow-hidden rounded-full bg-white/10">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-[#38bdf8]" />
            </div>
          </div>
        ) : error || !data ? (
          <div className="space-y-5">
            <div className="rounded-3xl border border-rose-400/25 bg-[#081320]/95 p-6 text-center sm:p-8">
              <p className="text-[11px] font-black uppercase tracking-[0.18em] text-rose-300">
                {errorCode === 'PUBLIC_PLAYER_INACTIVE'
                  ? 'Inactive Player'
                  : errorCode === 'PUBLIC_PLAYER_NOT_FOUND'
                    ? 'Player ID Not Found'
                    : 'Unable to Load'}
              </p>
              <h1 className="mt-2 text-xl font-black text-white sm:text-2xl">
                {error || 'Head-to-head rivalry unavailable.'}
              </h1>
              <p className="mx-auto mt-2 max-w-md text-xs text-[#9fb1c2] sm:text-sm">
                Tip: Pick an opponent by name below instead of typing player IDs manually.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setAttempt((n) => n + 1)}
                  className="min-h-10 rounded-xl bg-[#38bdf8] px-4 text-xs font-black uppercase tracking-[0.08em] text-[#050c14] hover:bg-[#7dd3fc]"
                >
                  Retry
                </button>
                <Link
                  href="/public/tournaments"
                  className="min-h-10 inline-flex items-center rounded-xl border border-white/15 px-4 text-xs font-bold text-[#cbd5e1] hover:border-white/35"
                >
                  Browse Tournaments
                </Link>
              </div>
            </div>
            {playerA ? (
              <H2hOpponentPicker
                playerCode={playerA}
                title="Choose a verified opponent instead"
                onSelect={(oppCode) => navigatePair(playerA, oppCode)}
              />
            ) : null}
          </div>
        ) : (
          <>
            {pickerOpen || samePlayer ? (
              <H2hOpponentPicker
                playerCode={data.playerA.playerCode}
                excludeCode={data.playerB.playerCode}
                title={
                  samePlayer
                    ? 'Pick a different opponent to compare'
                    : `Compare ${data.playerA.displayName} against another opponent`
                }
                onSelect={(oppCode) => navigatePair(data.playerA.playerCode, oppCode)}
              />
            ) : null}

            {/* Broadcast Hero Rivalry Card */}
            <section className="relative overflow-hidden rounded-3xl border border-[#38bdf8]/30 bg-[radial-gradient(circle_at_15%_15%,rgba(16,185,129,0.18),transparent_42%),radial-gradient(circle_at_85%_15%,rgba(56,189,248,0.22),transparent_44%),linear-gradient(160deg,#081524_0%,#050c14_100%)] p-5 shadow-2xl sm:p-8">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="rounded-full border border-[#38bdf8]/35 bg-[#38bdf8]/12 px-3 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-[#bae6fd]">
                  {matches} Verified {matches === 1 ? 'Meeting' : 'Meetings'}
                </span>
                {streakLabel ? (
                  <span className="rounded-full border border-emerald-400/35 bg-emerald-500/12 px-3 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-emerald-300">
                    {streakLabel}
                  </span>
                ) : null}
              </div>

              {/* Players vs Emblem */}
              <div className="mt-6 grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-6">
                <Link
                  href={`/public/players/${encodeURIComponent(data.playerA.playerCode)}`}
                  className="group flex flex-col items-center gap-2 text-center"
                >
                  {leader === 'A' ? (
                    <span className="rounded-full bg-emerald-400 px-2.5 py-0.5 text-[9px] font-black uppercase tracking-[0.14em] text-[#04130d]">
                      Leading
                    </span>
                  ) : (
                    <span className="h-4" aria-hidden="true" />
                  )}
                  <H2hAvatar
                    name={data.playerA.displayName}
                    imageUrl={data.playerA.profileImageUrl}
                    size="lg"
                    accent="emerald"
                  />
                  <div className="min-w-0 max-w-full">
                    <p className="truncate text-base font-black text-white group-hover:text-emerald-300 sm:text-2xl">
                      {data.playerA.displayName}
                      {data.playerA.isVerified ? (
                        <span className="ml-1 text-sm text-[#38bdf8]" title="Verified">✓</span>
                      ) : null}
                    </p>
                    <p className="font-mono text-[10px] text-[#8ea3b8] sm:text-xs">
                      {data.playerA.playerCode}
                    </p>
                  </div>
                </Link>

                <div className="flex flex-col items-center gap-1.5">
                  <span className="inline-flex h-12 w-12 rotate-45 items-center justify-center rounded-2xl border-2 border-[#7dd3fc]/60 bg-[#081c30] shadow-lg sm:h-14 sm:w-14">
                    <span className="-rotate-45 text-xs font-black tracking-wider text-[#bae6fd] sm:text-sm">
                      VS
                    </span>
                  </span>
                  {leader === 'LEVEL' ? (
                    <span className="text-[9px] font-black uppercase tracking-[0.14em] text-[#7dd3fc]">
                      All Square
                    </span>
                  ) : null}
                </div>

                <Link
                  href={`/public/players/${encodeURIComponent(data.playerB.playerCode)}`}
                  className="group flex flex-col items-center gap-2 text-center"
                >
                  {leader === 'B' ? (
                    <span className="rounded-full bg-[#38bdf8] px-2.5 py-0.5 text-[9px] font-black uppercase tracking-[0.14em] text-[#050c14]">
                      Leading
                    </span>
                  ) : (
                    <span className="h-4" aria-hidden="true" />
                  )}
                  <H2hAvatar
                    name={data.playerB.displayName}
                    imageUrl={data.playerB.profileImageUrl}
                    size="lg"
                    accent="sky"
                  />
                  <div className="min-w-0 max-w-full">
                    <p className="truncate text-base font-black text-white group-hover:text-[#7dd3fc] sm:text-2xl">
                      {data.playerB.displayName}
                      {data.playerB.isVerified ? (
                        <span className="ml-1 text-sm text-[#38bdf8]" title="Verified">✓</span>
                      ) : null}
                    </p>
                    <p className="font-mono text-[10px] text-[#8ea3b8] sm:text-xs">
                      {data.playerB.playerCode}
                    </p>
                  </div>
                </Link>
              </div>

              {/* W-D-W Scoreboard Trio */}
              <div className="mt-6 grid grid-cols-3 gap-2.5 sm:gap-4">
                <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/12 p-3 text-center sm:p-5">
                  <p className="text-3xl font-black tabular-nums text-emerald-300 sm:text-5xl">
                    {data.summary.playerAWins}
                  </p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-100/80">
                    Wins
                  </p>
                </div>
                <div className="rounded-2xl border border-white/12 bg-white/6 p-3 text-center sm:p-5">
                  <p className="text-3xl font-black tabular-nums text-slate-200 sm:text-5xl">
                    {data.summary.draws}
                  </p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#b7c6d6]">
                    Draws
                  </p>
                </div>
                <div className="rounded-2xl border border-[#38bdf8]/35 bg-[#38bdf8]/12 p-3 text-center sm:p-5">
                  <p className="text-3xl font-black tabular-nums text-[#38bdf8] sm:text-5xl">
                    {data.summary.playerBWins}
                  </p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#bae6fd]/80">
                    Wins
                  </p>
                </div>
              </div>

              {/* Proportional Dominance Bar */}
              <div className="mt-5">
                <div className="flex h-3 w-full gap-1 overflow-hidden rounded-full bg-white/8">
                  {matches > 0 ? (
                    <>
                      {data.summary.playerAWins > 0 ? (
                        <div className="h-full rounded-full bg-emerald-400" style={{ width: `${winRateA}%` }} />
                      ) : null}
                      {data.summary.draws > 0 ? (
                        <div className="h-full rounded-full bg-slate-400" style={{ width: `${drawRate}%` }} />
                      ) : null}
                      {data.summary.playerBWins > 0 ? (
                        <div className="h-full rounded-full bg-[#38bdf8]" style={{ width: `${winRateB}%` }} />
                      ) : null}
                    </>
                  ) : null}
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] font-bold">
                  <span className="text-emerald-300">{winRateA}% Win</span>
                  <span className="text-[#b7c6d6]">{drawRate}% Draw</span>
                  <span className="text-[#7dd3fc]">{winRateB}% Win</span>
                </div>
              </div>

              {/* Form Strip */}
              {form.length > 0 ? (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8ea3b8]">
                    Last {form.length}:
                  </span>
                  {form.map((outcome, idx) => (
                    <span
                      key={`${outcome}-${idx}`}
                      title={
                        outcome === 'A'
                          ? `${data.playerA.displayName} win`
                          : outcome === 'B'
                            ? `${data.playerB.displayName} win`
                            : 'Draw'
                      }
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border text-xs font-black ${
                        outcome === 'A'
                          ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-300'
                          : outcome === 'B'
                            ? 'border-[#38bdf8]/50 bg-[#38bdf8]/20 text-[#bae6fd]'
                            : 'border-white/20 bg-white/10 text-slate-200'
                      }`}
                    >
                      {outcome}
                    </span>
                  ))}
                </div>
              ) : null}
            </section>

            {/* Opta-Style Stats Comparison */}
            <section className="rounded-3xl border border-white/10 bg-[#081320]/85 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-black text-white">Rivalry Breakdown</h2>
                <span className="text-xs text-[#8ea3b8]">
                  Avg {avgTotalGoals} goals / match
                </span>
              </div>
              <div className="mt-4 space-y-4">
                <CompareBarRow
                  label="Goals Scored"
                  leftDisplay={String(data.summary.playerAGoals)}
                  rightDisplay={String(data.summary.playerBGoals)}
                  leftValue={data.summary.playerAGoals}
                  rightValue={data.summary.playerBGoals}
                />
                <CompareBarRow
                  label="Avg Goals / Match"
                  leftDisplay={avgGoalsA.toFixed(1)}
                  rightDisplay={avgGoalsB.toFixed(1)}
                  leftValue={avgGoalsA}
                  rightValue={avgGoalsB}
                />
                <CompareBarRow
                  label="Clean Sheets"
                  leftDisplay={String(data.insights?.cleanSheetsA ?? 0)}
                  rightDisplay={String(data.insights?.cleanSheetsB ?? 0)}
                  leftValue={data.insights?.cleanSheetsA ?? 0}
                  rightValue={data.insights?.cleanSheetsB ?? 0}
                />
              </div>

              {(data.insights?.biggestWinA || data.insights?.biggestWinB) ? (
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-emerald-400/20 bg-emerald-500/8 px-4 py-3">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-300">
                      Biggest Win · {data.playerA.displayName}
                    </p>
                    <p className="mt-1 font-mono text-lg font-black text-white">
                      {data.insights.biggestWinA
                        ? `${data.insights.biggestWinA.scoreA} – ${data.insights.biggestWinA.scoreB}`
                        : '—'}
                    </p>
                    {data.insights.biggestWinA ? (
                      <p className="text-[11px] text-[#9fb1c2]">
                        {data.insights.biggestWinA.tournamentName} · {data.insights.biggestWinA.roundName}
                      </p>
                    ) : null}
                  </div>
                  <div className="rounded-2xl border border-[#38bdf8]/20 bg-[#38bdf8]/8 px-4 py-3">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#7dd3fc]">
                      Biggest Win · {data.playerB.displayName}
                    </p>
                    <p className="mt-1 font-mono text-lg font-black text-white">
                      {data.insights.biggestWinB
                        ? `${data.insights.biggestWinB.scoreA} – ${data.insights.biggestWinB.scoreB}`
                        : '—'}
                    </p>
                    {data.insights.biggestWinB ? (
                      <p className="text-[11px] text-[#9fb1c2]">
                        {data.insights.biggestWinB.tournamentName} · {data.insights.biggestWinB.roundName}
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>

            {/* Meetings Timeline with Tournament Filter */}
            <section className="rounded-3xl border border-white/10 bg-[#081320]/85 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-black text-white">
                  Verified Meetings ({filteredMeetings.length})
                </h2>
                {tournaments.length > 1 ? (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setTournamentFilter('ALL')}
                      className={`min-h-8 rounded-full border px-3 text-[11px] font-bold transition ${
                        tournamentFilter === 'ALL'
                          ? 'border-[#38bdf8] bg-[#38bdf8]/18 text-[#bae6fd]'
                          : 'border-white/12 text-[#8ea3b8] hover:text-white'
                      }`}
                    >
                      All ({allMeetings.length})
                    </button>
                    {tournaments.map((t) => {
                      const key = `${t.tournamentCode}::${t.tournamentName}`;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setTournamentFilter(key)}
                          className={`min-h-8 rounded-full border px-3 text-[11px] font-bold transition ${
                            tournamentFilter === key
                              ? 'border-[#38bdf8] bg-[#38bdf8]/18 text-[#bae6fd]'
                              : 'border-white/12 text-[#8ea3b8] hover:text-white'
                          }`}
                        >
                          {t.tournamentName} ({t.matches})
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>

              {filteredMeetings.length === 0 ? (
                <div className="mt-4 rounded-2xl border border-dashed border-white/12 px-4 py-8 text-center">
                  <p className="text-sm font-semibold text-white">No confirmed meetings yet</p>
                  <p className="mt-1 text-xs text-[#9fb1c2]">
                    {samePlayer
                      ? 'Choose a different opponent above to compare head-to-head stats.'
                      : 'Once these players complete a verified tournament match, their full H2H record will appear here.'}
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {visibleMeetings.map((meeting) => {
                    const aWon = meeting.scoreA > meeting.scoreB;
                    const bWon = meeting.scoreB > meeting.scoreA;
                    const chipClass = aWon
                      ? 'border-emerald-400/35 bg-emerald-500/14 text-emerald-300'
                      : bWon
                        ? 'border-[#38bdf8]/35 bg-[#38bdf8]/14 text-[#7dd3fc]'
                        : 'border-white/15 bg-white/8 text-slate-300';
                    const chipLabel = aWon
                      ? data.playerA.displayName.slice(0, 10)
                      : bWon
                        ? data.playerB.displayName.slice(0, 10)
                        : 'DRAW';

                    return (
                      <div
                        key={meeting.matchId}
                        className="flex items-center justify-between gap-2.5 rounded-2xl border border-white/8 bg-[#050c14]/75 px-3.5 py-3 sm:px-4"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {meeting.tournamentCode ? (
                              <Link
                                href={`/public/tournaments/${encodeURIComponent(meeting.tournamentCode)}`}
                                className="truncate text-sm font-bold text-white hover:text-[#bae6fd]"
                              >
                                {meeting.tournamentName}
                              </Link>
                            ) : (
                              <span className="truncate text-sm font-bold text-white">
                                {meeting.tournamentName}
                              </span>
                            )}
                            {meeting.mode && meeting.mode !== 'SOLO' ? (
                              <span className="shrink-0 rounded-md border border-white/12 bg-white/5 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#9fb1c2]">
                                {meeting.mode}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-[#8ea3b8]">
                            {meeting.roundName} ·{' '}
                            {new Date(meeting.confirmedAt).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                            })}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className={`rounded-lg border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${chipClass}`}>
                            {chipLabel}
                          </span>
                          <span className="font-mono text-base font-black tabular-nums text-white sm:text-lg">
                            <span className={aWon ? 'text-emerald-300' : ''}>{meeting.scoreA}</span>
                            <span className="mx-1 text-[#6d8299]">–</span>
                            <span className={bWon ? 'text-[#38bdf8]' : ''}>{meeting.scoreB}</span>
                          </span>
                        </div>
                      </div>
                    );
                  })}

                  {filteredMeetings.length > 8 ? (
                    <button
                      type="button"
                      onClick={() => setShowAllMeetings((prev) => !prev)}
                      className="mt-2 min-h-10 w-full rounded-xl border border-white/12 bg-white/4 text-xs font-bold text-[#bae6fd] transition hover:border-[#38bdf8]/45 hover:bg-[#38bdf8]/10"
                    >
                      {showAllMeetings
                        ? 'Show latest 8 meetings'
                        : `Show all ${filteredMeetings.length} meetings`}
                    </button>
                  ) : null}
                </div>
              )}
            </section>

            {/* Quick Opponent Switcher Always Accessible Below */}
            {!pickerOpen && !samePlayer ? (
              <H2hOpponentPicker
                playerCode={data.playerA.playerCode}
                excludeCode={data.playerB.playerCode}
                title={`Compare ${data.playerA.displayName} with another rival`}
                onSelect={(oppCode) => navigatePair(data.playerA.playerCode, oppCode)}
              />
            ) : null}

            {showShare ? (
              <ShareCardModal
                filename={`fc-arena-h2h-${data.playerA.playerCode.toLowerCase()}-vs-${data.playerB.playerCode.toLowerCase()}`}
                onClose={() => setShowShare(false)}
                spec={{
                  kind: 'H2H',
                  playerAName: data.playerA.displayName,
                  playerBName: data.playerB.displayName,
                  playerACode: data.playerA.playerCode,
                  playerBCode: data.playerB.playerCode,
                  playerAAvatar: data.playerA.profileImageUrl ?? null,
                  playerBAvatar: data.playerB.profileImageUrl ?? null,
                  playerAVerified: data.playerA.isVerified,
                  playerBVerified: data.playerB.isVerified,
                  playerAWins: data.summary.playerAWins,
                  playerBWins: data.summary.playerBWins,
                  draws: data.summary.draws,
                  playerAGoals: data.summary.playerAGoals,
                  playerBGoals: data.summary.playerBGoals,
                  totalMatches: data.summary.totalMatches,
                  cleanSheetsA: data.insights?.cleanSheetsA,
                  cleanSheetsB: data.insights?.cleanSheetsB,
                  biggestWinA: data.insights?.biggestWinA
                    ? `${data.insights.biggestWinA.scoreA}–${data.insights.biggestWinA.scoreB}`
                    : null,
                  biggestWinB: data.insights?.biggestWinB
                    ? `${data.insights.biggestWinB.scoreA}–${data.insights.biggestWinB.scoreB}`
                    : null,
                  biggestWinMarginA: data.insights?.biggestWinA?.margin ?? 0,
                  biggestWinMarginB: data.insights?.biggestWinB?.margin ?? 0,
                  streakLabel,
                  form,
                  recentMeetings: allMeetings.slice(0, 3).map((m) => ({
                    label: `${m.roundName} · ${m.tournamentName}`,
                    scoreA: m.scoreA,
                    scoreB: m.scoreB,
                  })),
                  shareUrl,
                }}
              />
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
