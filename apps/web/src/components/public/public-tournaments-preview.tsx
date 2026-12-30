'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiRequest } from '@/lib/api';

interface PublicTournamentSummary {
  code: string;
  name: string;
  status: string;
  mode: string;
  format: string;
  approvedEntries: number;
  maxEntries: number;
  league: {
    name: string;
    region: string | null;
  };
}

function statusTone(status: string) {
  if (status === 'ACTIVE') return 'border-emerald-400/35 bg-emerald-500/12 text-emerald-200';
  if (status === 'COMPLETED') return 'border-sky-400/35 bg-sky-500/12 text-[var(--theme-primary)]';
  return 'border-sky-400/35 bg-sky-500/12 text-sky-200';
}

export function PublicTournamentsPreview() {
  const [tournaments, setTournaments] = useState<PublicTournamentSummary[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<{ data?: { tournaments?: PublicTournamentSummary[] } }>(
      '/public/tournaments?limit=4',
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setTournaments(res.data?.tournaments ?? []);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setTournaments([]);
      });
    return () => controller.abort();
  }, []);

  if (tournaments === null || tournaments.length === 0) {
    return null;
  }

  return (
    <section className="mx-auto w-full max-w-7xl px-5 pb-16 sm:px-8 lg:px-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="premium-eyebrow">LIVE PUBLIC COMPETITIONS</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-white sm:text-3xl">
            Explore active tournaments
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-[#b7c6d6]">
            Follow verified results, standings, and playoff brackets with zero sign-in required.
          </p>
        </div>
        <Link
          href="/public/tournaments"
          className="theme-secondary-button premium-button"
        >
          View all tournaments
        </Link>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tournaments.map((item) => (
          <Link
            key={item.code}
            href={`/public/tournaments/${encodeURIComponent(item.code)}`}
            className="group rounded-2xl border border-[#38bdf8]/16 bg-[#081320]/82 p-5 transition hover:border-[#38bdf8]/50 hover:bg-[#0d2036]/92"
          >
            <div className="flex items-center justify-between gap-2">
              <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${statusTone(item.status)}`}>
                {item.status}
              </span>
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9fb1c2]">
                {item.mode}
              </span>
            </div>
            <h3 className="mt-4 truncate text-base font-semibold text-white group-hover:text-[#bae6fd]">
              {item.name}
            </h3>
            <p className="mt-1 truncate text-xs text-[#9fb1c2]">
              {item.league.name}
              {item.league.region ? ` · ${item.league.region}` : ''}
            </p>
            <div className="mt-4 flex items-center justify-between border-t border-white/8 pt-3 text-xs text-[#c4d0dd]">
              <span>{item.approvedEntries}/{item.maxEntries} entries</span>
              <span className="font-semibold text-[#7dd3fc]">Open →</span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
