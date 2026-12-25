'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { ShareCardModal } from '@/components/share/share-card-modal';
import { apiRequest } from '@/lib/api';
import { trackGrowthEvent } from '@/lib/growth-attribution';

interface PublicPlayerPayload {
  player: {
    playerCode: string;
    displayName: string;
    profileImageUrl: string | null;
    isVerified: boolean;
    joinedAt: string;
  };
  stats: {
    matches: number;
    wins: number;
    draws: number;
    losses: number;
    goalsFor: number;
    goalsAgainst: number;
    goalDifference: number;
    winRate: number;
    tournaments: number;
    achievements: number;
    form: string[];
  };
  achievements: Array<{ id: string; title: string; type: string; awardedAt: string }>;
  recentMatches: Array<{
    matchId: string;
    tournamentName: string;
    tournamentCode: string;
    roundName: string;
    confirmedAt: string;
    playerScore: number;
    opponentScore: number;
    outcome: 'W' | 'D' | 'L';
    opponentName: string;
    opponentPlayerCode: string | null;
  }>;
}

export default function PublicPlayerProfilePage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [data, setData] = useState<PublicPlayerPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [opponentCode, setOpponentCode] = useState('');
  const [showShare, setShowShare] = useState(false);

  useEffect(() => {
    if (!code) return;
    trackGrowthEvent('PUBLIC_PLAYER_VIEW', `/public/players/${code}`);
    const controller = new AbortController();
    setLoading(true);
    setError('');

    void apiRequest<{ data: PublicPlayerPayload }>(
      `/public/players/${encodeURIComponent(code)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) setData(res.data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Player profile not found.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [code]);

  function compareH2h(e: FormEvent) {
    e.preventDefault();
    const cleaned = opponentCode.trim().toUpperCase();
    if (!cleaned || !data) return;
    router.push(`/public/h2h/${encodeURIComponent(data.player.playerCode)}/${encodeURIComponent(cleaned)}`);
  }

  const shareUrl = data
    ? `https://fcarena.in/public/players/${encodeURIComponent(data.player.playerCode)}`
    : `https://fcarena.in/public/players/${encodeURIComponent(code ?? '')}`;

  return (
    <main className="fc-public-home min-h-screen px-5 py-8 text-white sm:px-8 lg:px-10">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/public/tournaments" className="text-xs font-bold uppercase tracking-[0.18em] text-[#e5c77f]">
            ← FC ARENA
          </Link>
          <div className="flex gap-2">
            {data ? (
              <button
                type="button"
                onClick={() => setShowShare(true)}
                className="min-h-10 rounded-xl bg-[#e5c77f] px-4 text-xs font-bold uppercase tracking-[0.1em] text-[#050c14] hover:bg-[#f5d77a]"
              >
                Share Card
              </button>
            ) : null}
            <Link href="/register" className="theme-secondary-button premium-button">
              Join FC ARENA
            </Link>
          </div>
        </div>

        {loading ? (
          <p className="mt-12 text-sm text-[#9fb1c2]">Loading player profile…</p>
        ) : error || !data ? (
          <div className="mt-10 rounded-2xl border border-white/10 bg-[#081320] p-8 text-center">
            <h1 className="text-xl font-bold">{error || 'Player not found'}</h1>
            <Link href="/public/tournaments" className="theme-primary-button premium-button mt-5 inline-flex">
              Browse Tournaments
            </Link>
          </div>
        ) : (
          <>
            <section className="mt-6 rounded-3xl border border-[#e5c77f]/25 bg-[#081320]/90 p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#e5c77f]">
                    {data.player.playerCode}
                    {data.player.isVerified ? ' · VERIFIED' : ''}
                  </p>
                  <h1 className="mt-2 text-3xl font-black tracking-[-0.04em] sm:text-5xl">
                    {data.player.displayName}
                  </h1>
                  <div className="mt-3 flex gap-1.5">
                    {data.stats.form.map((outcome, i) => (
                      <span
                        key={`${outcome}-${i}`}
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-lg text-xs font-black ${
                          outcome === 'W'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : outcome === 'L'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-slate-500/25 text-slate-300'
                        }`}
                      >
                        {outcome}
                      </span>
                    ))}
                  </div>
                </div>
                <form onSubmit={compareH2h} className="flex flex-wrap items-center gap-2">
                  <input
                    value={opponentCode}
                    onChange={(e) => setOpponentCode(e.target.value)}
                    placeholder="Opponent ID (e.g. FCA-0002)"
                    className="min-h-10 rounded-xl border border-white/15 bg-[#050c14] px-3 text-xs text-white placeholder:text-[#7f93a8]"
                  />
                  <button
                    type="submit"
                    className="min-h-10 rounded-xl border border-[#e5c77f]/50 px-3 text-xs font-bold text-[#f5d77a] hover:bg-[#e5c77f]/10"
                  >
                    Compare H2H
                  </button>
                </form>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  ['Matches', data.stats.matches],
                  ['Wins', data.stats.wins],
                  ['Win Rate', `${data.stats.winRate}%`],
                  ['Goals', data.stats.goalsFor],
                  ['GD', data.stats.goalDifference > 0 ? `+${data.stats.goalDifference}` : data.stats.goalDifference],
                  ['Trophies', data.stats.achievements],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-2xl border border-white/10 bg-[#050c14]/70 p-4 text-center">
                    <p className="text-2xl font-black text-[#f5d77a]">{value}</p>
                    <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#9fb1c2]">{label}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
              <div className="rounded-2xl border border-white/10 bg-[#081320]/80 p-5">
                <h2 className="text-base font-bold">Recent Verified Matches</h2>
                {data.recentMatches.length === 0 ? (
                  <p className="mt-4 text-sm text-[#9fb1c2]">No public verified matches yet.</p>
                ) : (
                  <div className="mt-4 space-y-2.5">
                    {data.recentMatches.map((match) => (
                      <div key={match.matchId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#050c14]/65 px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">
                            vs {match.opponentName}
                          </p>
                          <p className="truncate text-xs text-[#9fb1c2]">
                            {match.tournamentName} · {match.roundName}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-base font-black text-[#f5d77a]">
                            {match.playerScore}–{match.opponentScore}
                          </span>
                          {match.opponentPlayerCode ? (
                            <Link
                              href={`/public/h2h/${encodeURIComponent(data.player.playerCode)}/${encodeURIComponent(match.opponentPlayerCode)}`}
                              className="rounded-lg border border-white/12 px-2.5 py-1 text-[11px] font-bold text-[#cbd5e1] hover:border-[#e5c77f]/50"
                            >
                              H2H
                            </Link>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#081320]/80 p-5">
                <h2 className="text-base font-bold">Achievements &amp; Trophies</h2>
                {data.achievements.length === 0 ? (
                  <p className="mt-4 text-sm text-[#9fb1c2]">No public trophies awarded yet.</p>
                ) : (
                  <ul className="mt-4 space-y-2">
                    {data.achievements.map((item) => (
                      <li key={item.id} className="rounded-xl border border-[#e5c77f]/20 bg-[#e5c77f]/8 px-4 py-3">
                        <p className="text-sm font-bold text-[#f5d77a]">{item.title}</p>
                        <p className="mt-0.5 text-[11px] text-[#9fb1c2]">
                          {item.type.replaceAll('_', ' ')}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {showShare ? (
              <ShareCardModal
                filename={`fc-arena-player-${data.player.playerCode.toLowerCase()}`}
                onClose={() => setShowShare(false)}
                spec={{
                  kind: 'PLAYER_CARD',
                  displayName: data.player.displayName,
                  playerCode: data.player.playerCode,
                  verified: data.player.isVerified,
                  matches: data.stats.matches,
                  wins: data.stats.wins,
                  goalsFor: data.stats.goalsFor,
                  winRate: data.stats.winRate,
                  tournaments: data.stats.tournaments,
                  trophies: data.stats.achievements,
                  form: data.stats.form,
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
