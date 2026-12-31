'use client';

import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '@/lib/api';

export interface H2hOpponentSummary {
  playerCode: string;
  displayName: string;
  profileImageUrl: string | null;
  isVerified: boolean;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  lastPlayedAt: string;
}

interface SearchPlayerItem {
  playerCode: string;
  displayName: string;
  profileImageUrl: string | null;
  isVerified: boolean;
}

function initialsFor(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'FC';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
}

export function H2hAvatar({
  name,
  imageUrl,
  size = 'sm',
  accent = 'sky',
}: {
  name: string;
  imageUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  accent?: 'emerald' | 'sky' | 'slate';
}) {
  const [failed, setFailed] = useState(false);
  const dims =
    size === 'lg'
      ? 'h-16 w-16 text-xl sm:h-20 sm:w-20 sm:text-2xl'
      : size === 'md'
        ? 'h-11 w-11 text-sm'
        : 'h-9 w-9 text-xs';
  const ring =
    accent === 'emerald'
      ? 'border-emerald-400/55 bg-emerald-500/15 text-emerald-200'
      : accent === 'sky'
        ? 'border-[#38bdf8]/55 bg-[#38bdf8]/15 text-[#bae6fd]'
        : 'border-white/20 bg-white/10 text-slate-200';

  if (imageUrl && !failed) {
    return (
      <img
        src={imageUrl}
        alt={name}
        onError={() => setFailed(true)}
        className={`${dims} ${ring} shrink-0 rounded-full border-2 object-cover`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`${dims} ${ring} inline-flex shrink-0 items-center justify-center rounded-full border-2 font-black tracking-tight`}
    >
      {initialsFor(name)}
    </span>
  );
}

export function H2hOpponentPicker({
  playerCode,
  excludeCode,
  title = 'Pick an opponent to compare',
  onSelect,
  defaultMode = 'opponents',
}: {
  playerCode: string;
  excludeCode?: string;
  title?: string;
  onSelect: (opponentCode: string) => void;
  defaultMode?: 'opponents' | 'search';
}) {
  const [mode, setMode] = useState<'opponents' | 'search'>(defaultMode);
  const [query, setQuery] = useState('');
  const [opponents, setOpponents] = useState<H2hOpponentSummary[]>([]);
  const [opponentsLoading, setOpponentsLoading] = useState(true);
  const [opponentsError, setOpponentsError] = useState('');
  const [searchResults, setSearchResults] = useState<SearchPlayerItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState('');

  useEffect(() => {
    if (!playerCode) return;
    const controller = new AbortController();
    setOpponentsLoading(true);
    setOpponentsError('');

    void apiRequest<{ data: { opponents: H2hOpponentSummary[] } }>(
      `/public/players/${encodeURIComponent(playerCode)}/opponents?limit=50`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setOpponents(res.data.opponents ?? []);
          if ((res.data.opponents ?? []).length === 0 && defaultMode === 'opponents') {
            setMode('search');
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setOpponentsError('Could not load recent opponents right now.');
          setMode('search');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setOpponentsLoading(false);
      });

    return () => controller.abort();
  }, [playerCode, defaultMode]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setSearchError('');
      setSearchLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearchLoading(true);
      setSearchError('');
      void apiRequest<{ data: { players: SearchPlayerItem[] } }>(
        `/public/players?q=${encodeURIComponent(trimmed)}&limit=12`,
        { signal: controller.signal },
      )
        .then((res) => {
          if (!controller.signal.aborted) {
            const cleanedPlayer = playerCode.trim().toUpperCase();
            const cleanedExclude = excludeCode?.trim().toUpperCase();
            setSearchResults(
              (res.data.players ?? []).filter(
                (item) =>
                  item.playerCode.toUpperCase() !== cleanedPlayer &&
                  item.playerCode.toUpperCase() !== cleanedExclude,
              ),
            );
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSearchError('Search is temporarily unavailable. Please retry.');
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearchLoading(false);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, playerCode, excludeCode]);

  const filteredOpponents = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const cleanedExclude = excludeCode?.trim().toUpperCase();
    return opponents.filter((opp) => {
      if (cleanedExclude && opp.playerCode.toUpperCase() === cleanedExclude) return false;
      if (!needle) return true;
      return (
        opp.displayName.toLowerCase().includes(needle) ||
        opp.playerCode.toLowerCase().includes(needle)
      );
    });
  }, [opponents, query, excludeCode]);

  return (
    <div className="rounded-2xl border border-[#38bdf8]/22 bg-[#06101c]/95 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#7dd3fc]">
            1-Tap Head-to-Head
          </p>
          <h3 className="mt-0.5 text-sm font-bold text-white sm:text-base">{title}</h3>
        </div>
        <div className="flex rounded-xl border border-white/10 bg-[#040b14] p-1">
          <button
            type="button"
            onClick={() => setMode('opponents')}
            className={`min-h-9 rounded-lg px-3 text-[11px] font-bold transition ${
              mode === 'opponents'
                ? 'bg-[#38bdf8]/20 text-[#bae6fd]'
                : 'text-[#8ea3b8] hover:text-white'
            }`}
          >
            Played ({opponents.length})
          </button>
          <button
            type="button"
            onClick={() => setMode('search')}
            className={`min-h-9 rounded-lg px-3 text-[11px] font-bold transition ${
              mode === 'search'
                ? 'bg-[#38bdf8]/20 text-[#bae6fd]'
                : 'text-[#8ea3b8] hover:text-white'
            }`}
          >
            All Players
          </button>
        </div>
      </div>

      <div className="mt-3 flex gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name or ID (FCA-P-000004)"
          aria-label="Search opponent name or player ID"
          className="min-h-11 w-full rounded-xl border border-white/14 bg-[#040b14] px-3.5 text-sm text-white placeholder:text-[#70859c] focus:border-[#38bdf8]/60 focus:outline-none"
        />
        {query.trim().length >= 3 ? (
          <button
            type="button"
            onClick={() => {
              const firstMatch =
                mode === 'search' ? searchResults[0]?.playerCode : filteredOpponents[0]?.playerCode;
              if (firstMatch) {
                onSelect(firstMatch);
              } else {
                const candidate = query.trim().toUpperCase();
                if (/^(?:FCA-P-\d+|FCA-\d+|\d+)$/i.test(candidate)) {
                  onSelect(candidate);
                } else {
                  setMode('search');
                }
              }
            }}
            className="min-h-11 shrink-0 rounded-xl bg-[#38bdf8] px-4 text-xs font-black uppercase tracking-[0.08em] text-[#050c14] transition hover:bg-[#7dd3fc]"
          >
            Go
          </button>
        ) : null}
      </div>

      {mode === 'opponents' ? (
        <div className="mt-3">
          {opponentsLoading ? (
            <p className="py-5 text-center text-xs text-[#8ea3b8]">Loading tournament opponents…</p>
          ) : opponentsError ? (
            <p className="py-4 text-center text-xs text-rose-300">{opponentsError}</p>
          ) : filteredOpponents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/12 px-4 py-5 text-center">
              <p className="text-xs text-[#9fb1c2]">
                {query.trim()
                  ? 'No played opponent matches that search.'
                  : 'No active tournament opponents recorded yet.'}
              </p>
              <button
                type="button"
                onClick={() => setMode('search')}
                className="mt-2.5 min-h-9 rounded-lg border border-[#38bdf8]/40 px-3 text-xs font-bold text-[#bae6fd] hover:bg-[#38bdf8]/12"
              >
                Search all FC ARENA players
              </button>
            </div>
          ) : (
            <div className="grid max-h-72 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {filteredOpponents.map((opp) => {
                const recordTone =
                  opp.wins > opp.losses
                    ? 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300'
                    : opp.losses > opp.wins
                      ? 'border-sky-400/30 bg-sky-500/12 text-[#7dd3fc]'
                      : 'border-white/15 bg-white/6 text-slate-200';
                return (
                  <button
                    key={opp.playerCode}
                    type="button"
                    onClick={() => onSelect(opp.playerCode)}
                    className="flex min-h-14 items-center justify-between gap-2.5 rounded-xl border border-white/10 bg-[#081320]/90 px-3 py-2.5 text-left transition hover:border-[#38bdf8]/55 hover:bg-[#0d1f33]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <H2hAvatar
                        name={opp.displayName}
                        imageUrl={opp.profileImageUrl}
                        size="sm"
                        accent="sky"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-white">
                          {opp.displayName}
                          {opp.isVerified ? (
                            <span className="ml-1 text-[11px] text-[#38bdf8]" title="Verified">✓</span>
                          ) : null}
                        </p>
                        <p className="truncate font-mono text-[10px] text-[#8ea3b8]">
                          {opp.playerCode} · {opp.matches} {opp.matches === 1 ? 'game' : 'games'}
                        </p>
                      </div>
                    </div>
                    <span className={`shrink-0 rounded-lg border px-2 py-1 font-mono text-[11px] font-black ${recordTone}`}>
                      {opp.wins}W-{opp.draws}D-{opp.losses}L
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3">
          {query.trim().length < 2 ? (
            <p className="py-5 text-center text-xs text-[#8ea3b8]">
              Type at least 2 letters or a player ID (e.g. <span className="font-mono text-[#bae6fd]">Abuu</span> or <span className="font-mono text-[#bae6fd]">FCA-P-000004</span>).
            </p>
          ) : searchLoading ? (
            <p className="py-5 text-center text-xs text-[#8ea3b8]">Searching FC ARENA players…</p>
          ) : searchError ? (
            <p className="py-4 text-center text-xs text-rose-300">{searchError}</p>
          ) : searchResults.length === 0 ? (
            <p className="py-5 text-center text-xs text-[#9fb1c2]">
              No active player found matching &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            <div className="grid max-h-72 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {searchResults.map((player) => (
                <button
                  key={player.playerCode}
                  type="button"
                  onClick={() => onSelect(player.playerCode)}
                  className="flex min-h-14 items-center justify-between gap-2.5 rounded-xl border border-white/10 bg-[#081320]/90 px-3 py-2.5 text-left transition hover:border-[#38bdf8]/55 hover:bg-[#0d1f33]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <H2hAvatar
                      name={player.displayName}
                      imageUrl={player.profileImageUrl}
                      size="sm"
                      accent="sky"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">
                        {player.displayName}
                        {player.isVerified ? (
                          <span className="ml-1 text-[11px] text-[#38bdf8]" title="Verified">✓</span>
                        ) : null}
                      </p>
                      <p className="truncate font-mono text-[10px] text-[#8ea3b8]">
                        {player.playerCode}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-lg border border-[#38bdf8]/35 bg-[#38bdf8]/12 px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.08em] text-[#bae6fd]">
                    Compare →
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
