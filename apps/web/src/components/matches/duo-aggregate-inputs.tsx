'use client';

import { useState } from 'react';
import { duoPlayerLabel } from './duo-player-label';
import { squadMatchupLabel } from '@/lib/team-slots';
import styles from './duo-scoreboard.module.css';

/** Individual games contribute to one combined team score. */
export type DuoGame = {
  homePlayerId: string;
  awayPlayerId: string;
  homeGoals: number;
  awayGoals: number;
};
export type DuoEntry = {
  id: string;
  members: Array<{ id: string; fullName: string; inGameName: string | null; slotIndex?: number; roleLabel?: string }>;
};

const members = (entry: DuoEntry | null) => {
  const list = [...(entry?.members ?? [])];
  if (list.length > 2) {
    return list.sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0));
  }
  return list.sort((a, b) => a.id.localeCompare(b.id));
};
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

  const pairings = validSquads
    ? crossPlay
      ? fixturePairings(homePlayers, awayPlayers, true)
      : sideSize === 2
        ? fixturePairings(homePlayers, awayPlayers, false, swapAway)
        : homePlayers.map((player, index) => ({
            player,
            opponent: awayPlayers[index]!,
          }))
    : [];

  const [scores, setScores] = useState(() => pairings.map(({ player, opponent }) => {
    const game = initial?.find(item => item.homePlayerId === player.id && item.awayPlayerId === opponent.id);
    return { home: game?.homeGoals.toString() ?? '', away: game?.awayGoals.toString() ?? '' };
  }));
  if (!validSquads) {
    return <p className="theme-danger" role="alert">Both entries need matching verified squad rosters before results can be submitted.</p>;
  }

  const update = (index: number, side: 'home' | 'away', value: string) => {
    setScores(current => current.map((item, currentIndex) =>
      currentIndex === index ? { ...item, [side]: value } : item));
  };
  const total = (side: 'home' | 'away') =>
    scores.some(item => item[side] === '') ? '—' :
      scores.reduce((sum, item) => sum + Number(item[side]), 0);
  const modeLabel = sideSize > 2 ? 'Team' : 'Duo';
  const totalGames = crossPlay ? 4 : sideSize;

  return <div className={`col-span-full ${styles.panel}`}>
    <header className={styles.header}>
      <div className={styles.eyebrowRow}>
        <span className={styles.eyebrow}>{modeLabel} Aggregate · {totalGames} Games</span>
      </div>
      <h3 className={styles.title}>
        {crossPlay ? 'Each Player Faces Both Opponents' : sideSize > 2 ? 'Matchday Scoreboard' : 'Each Player Plays One Game'}
      </h3>
      <p className={styles.subtitle}>
        {sideSize > 2
          ? 'All matching roles play 1v1. Combined goals decide the fixture.'
          : 'Individual scores add up. The higher combined total wins.'}
      </p>
    </header>
    {!crossPlay && sideSize === 2 && <button type="button" disabled={disabled} onClick={() => setSwapAway(current => !current)}
      className={styles.swapBtn}>
      Swap opponent pairings
    </button>}
    <div className={styles.gamesList}>
      {pairings.map(({ player, opponent }, index) => {
        const slotIndex = player.slotIndex ?? index;
        return <div key={player.id + ":" + opponent.id + ":" + index} className={styles.gameCard}>
          <div className={styles.gameTopBar}>
            <div className={styles.gameMetaLeft}>
              <span className={styles.gamePill}>Game {index + 1}</span>
              {sideSize > 2 ? <span className={styles.rolePill}>{squadMatchupLabel(slotIndex, 'TEAM')}</span> : null}
            </div>
          </div>
          <div className={styles.cardBody}>
            <input type="hidden" name={prefix + 'AwayPlayer' + index} value={opponent.id} />
            <div className={styles.scoreboard}>
              <label className={styles.sideCol}>
                <span className={styles.sideTag}>Home</span>
                <span className={styles.playerName}>{label(player)}</span>
                <input type="number" inputMode="numeric" min={0} max={99} required
                  disabled={disabled} name={prefix + 'Home' + index} placeholder="–"
                  aria-label={`Game ${index + 1} home goals: ${label(player)}`}
                  value={scores[index]?.home ?? ''} onChange={event => update(index, 'home', event.target.value)}
                  className={styles.scoreInput} />
              </label>
              <div className={styles.vsCol} aria-hidden="true">
                <span className={styles.vsBadge}>VS</span>
              </div>
              <label className={styles.sideCol}>
                <span className={`${styles.sideTag} ${styles.sideTagAway}`}>Away</span>
                <span className={`${styles.playerName} ${styles.playerNameAway}`}>{label(opponent)}</span>
                <input type="number" inputMode="numeric" min={0} max={99} required
                  disabled={disabled} name={prefix + 'Away' + index} placeholder="–"
                  aria-label={`Game ${index + 1} away goals: ${label(opponent)}`}
                  value={scores[index]?.away ?? ''} onChange={event => update(index, 'away', event.target.value)}
                  className={styles.scoreInput} />
              </label>
            </div>
          </div>
        </div>;
      })}
    </div>
    <div className={styles.aggregateBar} role="status">
      <span className={styles.progressText}>Combined {modeLabel} score</span>
      <strong className={styles.totalScore}>{total('home')} – {total('away')}</strong>
    </div>
  </div>;
}
