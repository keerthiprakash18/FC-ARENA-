'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiRequest } from '@/lib/api';

interface PublicTournamentItem {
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

const STATUS_FILTERS = ['ALL', 'ACTIVE', 'REGISTRATION_OPEN', 'COMPLETED'] as const;

export default function PublicTournamentsDirectoryPage() {
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]>('ALL');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [items, setItems] = useState<PublicTournamentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ limit: '36' });
    if (status !== 'ALL') params.set('status', status);
    if (debouncedQuery) params.set('q', debouncedQuery);

    void apiRequest<{ data?: { tournaments?: PublicTournamentItem[] } }>(
      `/public/tournaments?${params.toString()}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setItems(res.data?.tournaments ?? []);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && !(err instanceof Error && err.name === 'AbortError')) {
          setError('Could not load public tournaments right now.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [status, debouncedQuery]);

  return (
    <main className="fc-public-home min-h-screen px-5 py-8 text-white sm:px-8 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-6">
          <div>
            <Link href="/" className="text-xs font-bold uppercase tracking-[0.18em] text-[#7dd3fc]">
              ← FC ARENA
            </Link>
            <h1 className="mt-2 text-3xl font-bold tracking-[-0.04em] sm:text-4xl">
              Public Tournaments
            </h1>
            <p className="mt-2 text-sm text-[#b7c6d6]">
              Explore live EA FC Mobile competitions, standings, verified results, and playoff brackets worldwide.
            </p>
          </div>
          <div className="flex gap-2">
            <Link href="/login" className="theme-secondary-button premium-button">Sign In</Link>
            <Link href="/register" className="theme-primary-button premium-button">Create Account</Link>
          </div>
        </header>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tournament, code, or league…"
            className="min-h-11 min-w-[240px] flex-1 rounded-xl border border-white/12 bg-[#081320] px-4 text-sm text-white placeholder:text-[#7f93a8] focus:border-[#38bdf8]/65 focus:outline-none"
          />
          <div className="flex flex-wrap gap-2">
            {STATUS_FILTERS.map((filter) => (
              <button
                key={filter}
                type="button"
                onClick={() => setStatus(filter)}
                className={`min-h-10 rounded-xl border px-3 text-xs font-bold uppercase tracking-[0.1em] transition ${
                  status === filter
                    ? 'border-[#38bdf8] bg-[#38bdf8]/15 text-[#bae6fd]'
                    : 'border-white/12 text-[#9fb1c2] hover:border-white/30'
                }`}
              >
                {filter.replaceAll('_', ' ')}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <p className="mt-10 text-sm text-[#9fb1c2]">Loading public tournaments…</p>
        ) : error ? (
          <p className="mt-10 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
            {error}
          </p>
        ) : items.length === 0 ? (
          <div className="mt-10 rounded-2xl border border-white/10 bg-[#081320] p-8 text-center">
            <h2 className="text-lg font-bold">No matching public tournaments</h2>
            <p className="mt-2 text-sm text-[#9fb1c2]">
              Try clearing your filter, or create your own league and tournament on FC ARENA.
            </p>
            <Link href="/register" className="theme-primary-button premium-button mt-5 inline-flex">
              Host a Tournament
            </Link>
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => (
              <Link
                key={item.code}
                href={`/public/tournaments/${encodeURIComponent(item.code)}`}
                className="group rounded-2xl border border-[#38bdf8]/18 bg-[#081320]/85 p-5 shadow-[0_12px_30px_rgba(0,0,0,0.22)] transition hover:border-[#38bdf8]/55 hover:bg-[#0d2036]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full border border-[#38bdf8]/40 bg-[#38bdf8]/12 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#bae6fd]">
                    {item.status.replaceAll('_', ' ')}
                  </span>
                  <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9fb1c2]">
                    {item.mode} · {item.format.replaceAll('_', ' ')}
                  </span>
                </div>
                <h2 className="mt-4 text-lg font-bold text-white group-hover:text-[#bae6fd]">
                  {item.name}
                </h2>
                <p className="mt-1 text-xs text-[#9fb1c2]">
                  {item.league.name}
                  {item.league.region ? ` · ${item.league.region}` : ''}
                </p>
                <div className="mt-4 flex items-center justify-between border-t border-white/8 pt-3 text-xs text-[#cbd5e1]">
                  <span>{item.approvedEntries}/{item.maxEntries} entries</span>
                  <span className="font-bold text-[#7dd3fc]">View →</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
