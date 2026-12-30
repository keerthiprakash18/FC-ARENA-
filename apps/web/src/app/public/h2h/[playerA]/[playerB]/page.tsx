'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ShareCardModal } from '@/components/share/share-card-modal';
import { apiRequest } from '@/lib/api';
import { trackGrowthEvent } from '@/lib/growth-attribution';

interface H2hPayload {
  playerA: { playerCode: string; displayName: string; isVerified: boolean };
  playerB: { playerCode: string; displayName: string; isVerified: boolean };
  summary: {
    totalMatches: number;
    playerAWins: number;
    playerBWins: number;
    draws: number;
    playerAGoals: number;
    playerBGoals: number;
  };
  recentMeetings: Array<{
    matchId: string;
    tournamentName: string;
    tournamentCode: string;
    roundName: string;
    confirmedAt: string;
    scoreA: number;
    scoreB: number;
    winnerCode: string | null;
  }>;
}

export default function PublicH2hPage() {
  const { playerA, playerB } = useParams<{ playerA: string; playerB: string }>();
  const [data, setData] = useState<H2hPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showShare, setShowShare] = useState(false);

  useEffect(() => {
    if (!playerA || !playerB) return;
    trackGrowthEvent('PUBLIC_H2H_VIEW', `/public/h2h/${playerA}/${playerB}`);
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void apiRequest<{ data: H2hPayload }>(
      `/public/h2h/${encodeURIComponent(playerA)}/${encodeURIComponent(playerB)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) setData(res.data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Could not load head-to-head rivalry.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [playerA, playerB]);

  const shareUrl = `https://fcarena.in/public/h2h/${encodeURIComponent(playerA ?? '')}/${encodeURIComponent(playerB ?? '')}`;

  return (
    <main className="fc-public-home min-h-screen px-5 py-8 text-white sm:px-8 lg:px-10">
      <div className="mx-auto max-w-4xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/public/tournaments" className="text-xs font-bold uppercase tracking-[0.18em] text-[#7dd3fc]">
            ← FC ARENA
          </Link>
          <div className="flex gap-2">
            {data ? (
              <button
                type="button"
                onClick={() => setShowShare(true)}
                className="min-h-10 rounded-xl bg-[#7dd3fc] px-4 text-xs font-bold uppercase tracking-[0.1em] text-[#050c14] hover:bg-[#bae6fd]"
              >
                Share H2H Card
              </button>
            ) : null}
            <Link href="/register" className="theme-secondary-button premium-button">Join FC ARENA</Link>
          </div>
        </div>

        {loading ? (
          <p className="mt-12 text-sm text-[#9fb1c2]">Loading rivalry stats…</p>
        ) : error || !data ? (
          <div className="mt-10 rounded-2xl border border-white/10 bg-[#081320] p-8 text-center">
            <h1 className="text-xl font-bold">{error || 'Head-to-head unavailable'}</h1>
          </div>
        ) : (
          <>
            <section className="mt-6 rounded-3xl border border-[#7dd3fc]/25 bg-[#081320]/90 p-6 text-center sm:p-8">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#9fb1c2]">
                {data.summary.totalMatches} Verified Career Meetings
              </p>
              <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-4">
                <div>
                  <Link href={`/public/players/${encodeURIComponent(data.playerA.playerCode)}`} className="text-lg font-black text-white hover:text-[#bae6fd] sm:text-2xl">
                    {data.playerA.displayName}
                  </Link>
                  <p className="text-xs text-[#9fb1c2]">{data.playerA.playerCode}</p>
                </div>
                <span className="rounded-full border border-[#7dd3fc]/40 bg-[#7dd3fc]/12 px-3 py-1 text-xs font-black text-[#bae6fd]">VS</span>
                <div>
                  <Link href={`/public/players/${encodeURIComponent(data.playerB.playerCode)}`} className="text-lg font-black text-white hover:text-[#bae6fd] sm:text-2xl">
                    {data.playerB.displayName}
                  </Link>
                  <p className="text-xs text-[#9fb1c2]">{data.playerB.playerCode}</p>
                </div>
              </div>

              <div className="mt-6 grid grid-cols-3 gap-3">
                <div className="rounded-2xl border border-emerald-400/25 bg-emerald-500/10 p-4">
                  <p className="text-4xl font-black text-emerald-300">{data.summary.playerAWins}</p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#b7c6d6]">Wins</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <p className="text-4xl font-black text-slate-200">{data.summary.draws}</p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#b7c6d6]">Draws</p>
                </div>
                <div className="rounded-2xl border border-sky-400/25 bg-sky-500/10 p-4">
                  <p className="text-4xl font-black text-sky-300">{data.summary.playerBWins}</p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#b7c6d6]">Wins</p>
                </div>
              </div>

              <p className="mt-5 text-sm font-semibold text-[#bae6fd]">
                Total Goals: {data.summary.playerAGoals} – {data.summary.playerBGoals}
              </p>
            </section>

            <section className="mt-6 rounded-2xl border border-white/10 bg-[#081320]/80 p-5">
              <h2 className="text-base font-bold">Recent Meetings</h2>
              {data.recentMeetings.length === 0 ? (
                <p className="mt-4 text-sm text-[#9fb1c2]">No confirmed meetings between these players yet.</p>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {data.recentMeetings.map((meeting) => (
                    <div key={meeting.matchId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#050c14]/65 px-4 py-3">
                      <div>
                        {meeting.tournamentCode ? (
                          <Link href={`/public/tournaments/${encodeURIComponent(meeting.tournamentCode)}`} className="text-sm font-semibold hover:text-[#bae6fd]">
                            {meeting.tournamentName}
                          </Link>
                        ) : (
                          <span className="text-sm font-semibold text-white">
                            {meeting.tournamentName}
                          </span>
                        )}
                        <p className="text-xs text-[#9fb1c2]">{meeting.roundName}</p>
                      </div>
                      <span className="font-mono text-lg font-black text-[#bae6fd]">
                        {meeting.scoreA} – {meeting.scoreB}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {showShare ? (
              <ShareCardModal
                filename={`fc-arena-h2h-${data.playerA.playerCode.toLowerCase()}-vs-${data.playerB.playerCode.toLowerCase()}`}
                onClose={() => setShowShare(false)}
                spec={{
                  kind: 'H2H',
                  playerAName: data.playerA.displayName,
                  playerBName: data.playerB.displayName,
                  playerAWins: data.summary.playerAWins,
                  playerBWins: data.summary.playerBWins,
                  draws: data.summary.draws,
                  playerAGoals: data.summary.playerAGoals,
                  playerBGoals: data.summary.playerBGoals,
                  totalMatches: data.summary.totalMatches,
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
