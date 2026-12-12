'use client';

import { useState } from 'react';
import { duoPlayerLabel } from './duo-player-label';

/** Individual games contribute to one combined team score. */
export type DuoGame = {
  homePlayerId: string;
  awayPlayerId: string;
  homeGoals: number;
  awayGoals: number;
};
export type DuoEntry = {
  id: string;
  members: Array<{ id: string; fullName: string; inGameName: string | null }>;
};

const members = (entry: DuoEntry | null) =>
  [...(entry?.members ?? [])].sort((a, b) => a.id.localeCompare(b.id));
const label = duoPlayerLabel;

function fixturePairings(home: ReturnType<typeof members>, away: ReturnType<typeof members>, crossPlay: boolean, swap = false) {
  if (crossPlay) {
    return home.flatMap(player => away.map(opponent => ({ player, opponent })));
  }
  return home.map((player, index) => ({
    player,
    opponent: away[home.length === 2 && swap ? 1 - index : index]!,
  }));
}

export function readDuoAggregateForm(
  data: FormData,
  home: DuoEntry | null,
  away: DuoEntry | null,
  prefix: string,
  gameCount = 2,
): { homeScore: number; awayScore: number; duoGames: DuoGame[] } {
  const homePlayers = members(home);
  const awayPlayers = members(away);
  const sideSize = homePlayers.length;
  if (sideSize < 2 || sideSize > 11 || awayPlayers.length !== sideSize) {
    throw new Error('Both teams must contain the required number of verified players before submitting.');
  }
  const crossPlay = sideSize === 2 && gameCount === 4;
  const games = fixturePairings(homePlayers, awayPlayers, crossPlay).map(({ player, opponent }, index) => {
    const homeInput = data.get(prefix + 'Home' + index);
    const awayInput = data.get(prefix + 'Away' + index);
    const awayPlayerId = crossPlay ? opponent.id : data.get(prefix + 'AwayPlayer' + index);
    if (typeof homeInput !== 'string' || !/^\d{1,2}$/.test(homeInput) ||
        typeof awayInput !== 'string' || !/^\d{1,2}$/.test(awayInput) ||
        typeof awayPlayerId !== 'string' || !awayPlayers.some(member => member.id === awayPlayerId)) {
      throw new Error(`Enter a valid score for each ${sideSize > 2 ? 'Team' : 'Duo'} game.`);
    }
    return {
      homePlayerId: player.id,
      awayPlayerId,
      homeGoals: Number(homeInput),
      awayGoals: Number(awayInput),
    };
  });
  if (!crossPlay && new Set(games.map(game => game.awayPlayerId)).size !== sideSize) {
    throw new Error(`Each away-side ${sideSize > 2 ? 'team' : 'Duo'} player must play exactly one game.`);
  }
  const homeScore = games.reduce((sum, game) => sum + game.homeGoals, 0);
  const awayScore = games.reduce((sum, game) => sum + game.awayGoals, 0);
  const maxTotal = sideSize > 2 ? Math.min(396, sideSize * 99) : 99;
  if (homeScore > maxTotal || awayScore > maxTotal) {
    throw new Error(`The combined score must be ${maxTotal} or fewer goals per side.`);
  }
  return { homeScore, awayScore, duoGames: games };
}

export function DuoAggregateInputs({
  home, away, prefix, initial, gameCount = 2, disabled = false,
}: {
  home: DuoEntry | null;
  away: DuoEntry | null;
  prefix: string;
  initial?: DuoGame[] | null;
  gameCount?: number;
  disabled?: boolean;
}) {
  const homePlayers = members(home);
  const awayPlayers = members(away);
  const sideSize = homePlayers.length;
  const validSquads = sideSize >= 2 && sideSize <= 11 && awayPlayers.length === sideSize;
  const crossPlay = sideSize === 2 && gameCount === 4;
  const [swapAway, setSwapAway] = useState(() =>
    Boolean(homePlayers[0] && initial?.find(game => game.homePlayerId === homePlayers[0].id)?.awayPlayerId === awayPlayers[1]?.id));
  const [pairedAwayIds, setPairedAwayIds] = useState<string[]>(() => {
    if (!validSquads || crossPlay) return [];
    const used = new Set<string>();
    return homePlayers.map((player) => {
      const saved = initial?.find(game => game.homePlayerId === player.id)?.awayPlayerId;
      if (saved && awayPlayers.some(m => m.id === saved) && !used.has(saved)) {
        used.add(saved);
        return saved;
      }
      const next = awayPlayers.find(m => !used.has(m.id)) ?? awayPlayers[0]!;
      used.add(next.id);
      return next.id;
    });
  });

  const pairings = validSquads
    ? crossPlay
      ? fixturePairings(homePlayers, awayPlayers, true)
      : sideSize === 2
        ? fixturePairings(homePlayers, awayPlayers, false, swapAway)
        : homePlayers.map((player, index) => ({
            player,
            opponent: awayPlayers.find(m => m.id === pairedAwayIds[index]) ?? awayPlayers[index]!,
          }))
    : [];

  const [scores, setScores] = useState(() => pairings.map(({ player, opponent }) => {
    const game = initial?.find(item => item.homePlayerId === player.id && item.awayPlayerId === opponent.id);
    return { home: game?.homeGoals.toString() ?? '', away: game?.awayGoals.toString() ?? '' };
  }));
  if (!validSquads) {
    return <p className="theme-danger" role="alert">Both entries need matching verified squad rosters before results can be submitted.</p>;
  }

  const swapTeamOpponent = (index: number, nextAwayId: string) => {
    setPairedAwayIds(current => {
      const copy = [...current];
      const otherIndex = copy.indexOf(nextAwayId);
      const previousId = copy[index];
      if (otherIndex >= 0 && previousId) copy[otherIndex] = previousId;
      copy[index] = nextAwayId;
      return copy;
    });
  };

  const update = (index: number, side: 'home' | 'away', value: string) => {
    setScores(current => current.map((item, currentIndex) =>
      currentIndex === index ? { ...item, [side]: value } : item));
  };
  const total = (side: 'home' | 'away') =>
    scores.some(item => item[side] === '') ? '—' :
      scores.reduce((sum, item) => sum + Number(item[side]), 0);
  const modeLabel = sideSize > 2 ? 'Team' : 'Duo';
  const totalGames = crossPlay ? 4 : sideSize;

  return <div className="col-span-full grid min-w-0 gap-4 rounded-2xl border border-amber-400/20 bg-black/10 p-4 sm:p-5">
    <header className="space-y-1">
      <p className="text-xs font-bold uppercase tracking-widest text-amber-300">{modeLabel} aggregate · {totalGames} games</p>
      <h3 className="theme-text text-lg font-semibold">{crossPlay ? "Each player faces both opponents" : "Each player plays one game"}</h3>
      <p className="theme-secondary-text text-sm">The individual scores are added. The higher combined goal total wins this fixture.</p>
    </header>
    {!crossPlay && sideSize === 2 && <button type="button" disabled={disabled} onClick={() => setSwapAway(current => !current)}
      className="theme-secondary-button min-h-11 justify-self-start rounded-xl border px-4 py-2 text-sm font-semibold">
      Swap opponent pairings
    </button>}
    {pairings.map(({ player, opponent }, index) => {
      return <div key={player.id + ":" + opponent.id + ":" + index} className="grid min-w-0 gap-3 rounded-xl border border-white/10 p-3">
        <p className="text-xs font-bold text-amber-300">Game {index + 1}</p>
        <p className="[overflow-wrap:anywhere] text-sm font-semibold">{label(player)} vs {label(opponent)}</p>
        {!crossPlay && sideSize > 2 ? (
          <label className="grid gap-1 text-xs font-semibold">
            <span className="theme-secondary-text">Opponent for {label(player)}</span>
            <select
              name={prefix + 'AwayPlayer' + index}
              value={opponent.id}
              disabled={disabled}
              onChange={event => swapTeamOpponent(index, event.target.value)}
              className="theme-field min-h-10 rounded-xl border px-3 py-1.5 text-sm font-semibold"
            >
              {awayPlayers.map(member => (
                <option key={member.id} value={member.id}>{label(member)}</option>
              ))}
            </select>
          </label>
        ) : (
          <input type="hidden" name={prefix + 'AwayPlayer' + index} value={opponent.id} />
        )}
        <div className="grid grid-cols-2 items-end gap-3">
          {(['home', 'away'] as const).map(side => (
            <label key={side} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 text-xs font-semibold">
              <span className="[overflow-wrap:anywhere]">{side === 'home' ? 'Home' : 'Away'}: {side === 'home' ? label(player) : label(opponent)} goals</span>
              <input type="number" inputMode="numeric" min={0} max={99} required
                disabled={disabled} name={prefix + (side === 'home' ? 'Home' : 'Away') + index}
                value={scores[index]?.[side] ?? ''} onChange={event => update(index, side, event.target.value)}
                className="theme-input min-h-11 w-full min-w-0 rounded-xl border px-3 py-2 text-center text-lg font-semibold tabular-nums" />
            </label>
          ))}
        </div>
      </div>;
    })}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-400/[.06] p-4" role="status">
      <span className="text-sm font-semibold">Combined {modeLabel} score</span>
      <strong className="text-xl font-bold tabular-nums">{total('home')} – {total('away')}</strong>
    </div>
  </div>;
}
