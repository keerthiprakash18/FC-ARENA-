'use client';

import { useRef, useState, type FormEvent } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import { ApiError } from '@/lib/api';
import type { DuoEntry, DuoGame } from './duo-aggregate-inputs';
import { PenaltyInputs, readPenaltyScores } from './penalty-inputs';
import { duoPlayerLabel } from './duo-player-label';
import { squadMatchupLabel, squadSlotLabel } from '@/lib/team-slots';
import styles from './duo-scoreboard.module.css';

type Member = DuoEntry['members'][number] & { isHistorical?: boolean };
type SavedGame = DuoGame & { version: number };
export type DuoProgress = {
  revision: number; games: SavedGame[]; completedGames: number; requiredGames: number;
  homeScore: number; awayScore: number; complete: boolean;
};
export type DuoProgressContext = {
  home: DuoEntry | null;
  away: DuoEntry | null;
  gameCount: number;
  penaltiesAllowed?: boolean;
  progress: DuoProgress;
  aliasFallback?: { home: boolean; away: boolean };
  homeCandidates?: Member[];
  awayCandidates?: Member[];
  pairings?: Array<{
    player: Member;
    opponent: Member;
    slotIndex?: number;
    homeSlotIndex?: number;
    awaySlotIndex?: number;
    homeRoleLabel?: string;
    awayRoleLabel?: string;
    isHistoricalHome?: boolean;
    isHistoricalAway?: boolean;
    roleLabel?: string;
  }>;
};
type Edit = { home: string; away: string; version: number };
const name = duoPlayerLabel;
const keyOf = (game: Pick<DuoGame, 'homePlayerId' | 'awayPlayerId'>) => `${game.homePlayerId}:${game.awayPlayerId}`;
const validScore = (value: string) => /^\d{1,2}$/.test(value);

export function DuoResultPanel({ matchId, context, canSave = true, canVerify = false, disabled = false, allowPenalties = false, homeName = 'Home', awayName = 'Away', onCompleted }: {
  matchId: string; context: DuoProgressContext; canSave?: boolean; canVerify?: boolean; disabled?: boolean;
  allowPenalties?: boolean; homeName?: string; awayName?: string; onCompleted: () => Promise<void> | void;
}) {
  const [responseProgress, setResponseProgress] = useState<DuoProgress | null>(null);
  const [reloadedContext, setReloadedContext] = useState<DuoProgressContext | null>(null);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [slotPicks, setSlotPicks] = useState<Record<number, { homeId?: string; awayId?: string }>>({});
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const writing = useRef(false);
  const activeContext = reloadedContext && reloadedContext.progress.revision >= context.progress.revision ? reloadedContext : context;
  const progress = responseProgress && responseProgress.revision > activeContext.progress.revision ? responseProgress : activeContext.progress;
  const orderSide = (list: DuoEntry['members'] | undefined) => {
    const copy = [...(list ?? [])];
    if (copy.length > 2) return copy.sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0));
    return copy.sort((a, b) => a.id.localeCompare(b.id));
  };
  const home = orderSide(activeContext.home?.members);
  const away = orderSide(activeContext.away?.members);
  const sideSize = home.length;
  const isTeamMode = sideSize > 2;
  const crossPlay = sideSize === 2 && activeContext.gameCount === 4;
  const savedSwap = progress.games.some(game => home.findIndex(player => player.id === game.homePlayerId) !== away.findIndex(player => player.id === game.awayPlayerId));
  const [swap, setSwap] = useState(false);
  const derivedPairings = sideSize >= 2 && away.length === sideSize ? (crossPlay
    ? home.flatMap(player => away.map(opponent => ({ player, opponent })))
    : home.map((player, index) => ({ player, opponent: away[sideSize === 2 && (progress.games.length ? savedSwap : swap) ? 1 - index : index]! }))) : [];
  const basePairings = activeContext.pairings && (crossPlay || activeContext.progress.games.length || sideSize > 2)
    ? activeContext.pairings : derivedPairings;
  const pairings = basePairings;
  const homeCandidates = activeContext.homeCandidates ?? [];
  const awayCandidates = activeContext.awayCandidates ?? [];
  const hasAliasFallback = Boolean(activeContext.aliasFallback?.home || activeContext.aliasFallback?.away);

  const rows = pairings.map((pairing, index) => {
    const baseKey = keyOf({ homePlayerId: pairing.player.id, awayPlayerId: pairing.opponent.id });
    const baseSaved = progress.games.find(game => keyOf(game) === baseKey);
    const pick = !baseSaved && !crossPlay && isTeamMode ? slotPicks[index] : undefined;
    const chosenHome = pick?.homeId ? (homeCandidates.find(m => m.id === pick.homeId) ?? pairing.player) : pairing.player;
    const chosenAway = pick?.awayId ? (awayCandidates.find(m => m.id === pick.awayId) ?? pairing.opponent) : pairing.opponent;
    const key = keyOf({ homePlayerId: chosenHome.id, awayPlayerId: chosenAway.id });
    const saved = progress.games.find(game => keyOf(game) === key);
    const homeSlotIndex = chosenHome.slotIndex ?? ('homeSlotIndex' in pairing && typeof pairing.homeSlotIndex === 'number' ? pairing.homeSlotIndex : index);
    const awaySlotIndex = chosenAway.slotIndex ?? ('awaySlotIndex' in pairing && typeof pairing.awaySlotIndex === 'number' ? pairing.awaySlotIndex : index);
    const isHistHome = !pick?.homeId && ('isHistoricalHome' in pairing ? Boolean(pairing.isHistoricalHome) : ('isHistorical' in chosenHome && Boolean(chosenHome.isHistorical)));
    const isHistAway = !pick?.awayId && ('isHistoricalAway' in pairing ? Boolean(pairing.isHistoricalAway) : ('isHistorical' in chosenAway && Boolean(chosenAway.isHistorical)));
    const homeRole = isHistHome ? 'Former player' : squadSlotLabel(homeSlotIndex, isTeamMode ? 'TEAM' : 'DUO');
    const awayRole = isHistAway ? 'Former player' : squadSlotLabel(awaySlotIndex, isTeamMode ? 'TEAM' : 'DUO');
    const matchupLabel = !isTeamMode
      ? ''
      : !isHistHome && !isHistAway && homeSlotIndex === awaySlotIndex
        ? squadMatchupLabel(homeSlotIndex, 'TEAM')
        : `${homeRole} vs ${awayRole}`;
    const edit = edits[key] ?? { home: saved?.homeGoals.toString() ?? '', away: saved?.awayGoals.toString() ?? '', version: saved?.version ?? 0 };
    const clean = Boolean(saved && validScore(edit.home) && validScore(edit.away) && Number(edit.home) === saved.homeGoals && Number(edit.away) === saved.awayGoals);
    return {
      player: chosenHome,
      opponent: chosenAway,
      slotIndex: homeSlotIndex,
      matchupLabel,
      key,
      saved,
      edit,
      clean,
      canPickHome: !saved && !crossPlay && isTeamMode && homeCandidates.length > 1,
      canPickAway: !saved && !crossPlay && isTeamMode && awayCandidates.length > 1,
    };
  });
  const ready = progress.complete && rows.length === activeContext.gameCount && rows.every(row => row.clean);
  const locked = disabled || !canSave || Boolean(busy);

  async function reloadSaved(savedKey?: string) {
    const result = await authenticatedRequest<{ data: { duoContext?: DuoProgressContext | null } }>(`/matches/${matchId}/results`, { cache: 'no-store' });
    if (result.data.duoContext) {
      setReloadedContext(result.data.duoContext);
      setResponseProgress(result.data.duoContext.progress);
      setSlotPicks(current => {
        if (!savedKey) return current;
        const next: Record<number, { homeId?: string; awayId?: string }> = {};
        for (const [idxStr, pick] of Object.entries(current)) {
          const idx = Number(idxStr);
          const pair = pairings[idx];
          if (!pair) continue;
          const hId = pick.homeId ?? pair.player.id;
          const aId = pick.awayId ?? pair.opponent.id;
          if (keyOf({ homePlayerId: hId, awayPlayerId: aId }) !== savedKey) next[idx] = pick;
        }
        return next;
      });
    }
  }
  function update(key: string, current: Edit, field: 'home' | 'away', value: string) {
    setEdits(values => ({ ...values, [key]: { ...current, [field]: value } }));
  }
  function pickPlayer(index: number, side: 'homeId' | 'awayId', userId: string) {
    setSlotPicks(current => ({ ...current, [index]: { ...current[index], [side]: userId } }));
  }
  async function saveGame(row: typeof rows[number]) {
    if (writing.current || locked) return;
    setError(''); setNotice('');
    if (!validScore(row.edit.home) || !validScore(row.edit.away)) { setError('Enter both scores for this game, from 0 to 99.'); return; }
    writing.current = true; setBusy(row.key);
    try {
      const result = await authenticatedRequest<{ data: { progress: DuoProgress } }>(`/matches/${matchId}/duo-games`, {
        method: 'PUT', body: JSON.stringify({ homePlayerId: row.player.id, awayPlayerId: row.opponent.id,
          homeGoals: Number(row.edit.home), awayGoals: Number(row.edit.away), expectedVersion: row.edit.version }),
      });
      setResponseProgress(result.data.progress);
      setEdits(current => { const next = { ...current }; delete next[row.key]; return next; });
      if (hasAliasFallback || row.canPickHome || row.canPickAway) {
        await reloadSaved(row.key).catch(() => {});
      }
      setNotice(`Game saved. ${result.data.progress.completedGames} of ${activeContext.gameCount} games saved.`);
    } catch (err) {
      const isConflict = err instanceof ApiError && err.status === 409;
      if (isConflict) {
        setEdits(current => {
          const next = { ...current };
          delete next[row.key];
          return next;
        });
      }
      setError(
        isConflict
          ? 'This game was updated elsewhere. Latest saved scores loaded — review and save again if needed.'
          : err instanceof Error
            ? err.message
            : 'Could not save this game. Your scores are kept; retry when connected.',
      );
      await reloadSaved().catch(() => {});
    } finally { writing.current = false; setBusy(''); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || locked || writing.current) return;
    const penalties = readPenaltyScores(new FormData(event.currentTarget));
    writing.current = true; setBusy('fixture'); setError(''); setNotice('');
    try {
      const result = await authenticatedRequest<{ data: { submission: { id: string }; message: string } }>(`/matches/${matchId}/results`, {
        method: 'POST', body: JSON.stringify({ homeScore: progress.homeScore, awayScore: progress.awayScore,
          duoGames: progress.games.map(({ homePlayerId, awayPlayerId, homeGoals, awayGoals }) => ({ homePlayerId, awayPlayerId, homeGoals, awayGoals })), ...penalties }),
      });
      if (canVerify) await authenticatedRequest(`/results/${result.data.submission.id}/confirm`, { method: 'POST' });
      setNotice(canVerify ? 'Fixture verified. Statistics and standings updated.' : result.data.message);
      await onCompleted();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'Could not finish this fixture. Saved games are kept.');
      await Promise.resolve(onCompleted()).catch(() => {});
    } finally { writing.current = false; setBusy(''); }
  }

  if (pairings.length !== activeContext.gameCount) {
    return <p role="alert">Both entries need matching verified squad sizes before games can be saved.</p>;
  }

  return (
    <form onSubmit={submit} className={styles.panel} aria-label={isTeamMode ? 'Individual Team results' : 'Individual Duo results'}>
      <header className={styles.header}>
        <div className={styles.eyebrowRow}>
          <span className={styles.eyebrow}>{isTeamMode ? 'Team Aggregate' : 'Duo Aggregate'} · {activeContext.gameCount} Games</span>
          <span className={styles.progressText}>{progress.completedGames}/{activeContext.gameCount} saved</span>
        </div>
        <h3 className={styles.title}>
          {isTeamMode ? 'Matchday Scoreboard' : 'Save Each Game As It Finishes'}
        </h3>
        <p className={styles.subtitle}>
          {isTeamMode
            ? `All ${activeContext.gameCount} head-to-head games combine into the official team score.`
            : `Saved scores persist automatically. Standings & stats update after all ${activeContext.gameCount} games are verified.`}
        </p>
        <p className={styles.note}>Saved games keep the players who played. Unsaved games follow the active roster.</p>
        {hasAliasFallback && progress.completedGames < activeContext.gameCount ? (
          <p role="note" className={styles.fallbackAlert}>
            An earlier game used a replaced player. Pick the exact teammate for any remaining game below.
          </p>
        ) : null}
      </header>

      {!isTeamMode && activeContext.gameCount === 2 && !progress.games.length ? (
        <button type="button" disabled={locked} className={styles.swapBtn} onClick={() => { setSwap(value => !value); setEdits({}); }}>
          Swap opponent pairings
        </button>
      ) : null}

      <div className={styles.gamesList}>
        {rows.map((row, index) => {
          const isDirty = Boolean(row.saved && !row.clean);
          return (
            <fieldset
              key={`${index}:${row.key}`}
              className={`${styles.gameCard} ${row.clean ? styles.gameCardSaved : isDirty ? styles.gameCardDirty : ''}`}
            >
              <legend className="sr-only">
                Game {index + 1}{row.matchupLabel ? ` · ${row.matchupLabel}` : ''}: {name(row.player)} vs {name(row.opponent)}
              </legend>
              <div className={styles.gameTopBar}>
                <div className={styles.gameMetaLeft}>
                  <span className={styles.gamePill}>Game {index + 1}</span>
                  {row.matchupLabel ? <span className={styles.rolePill}>{row.matchupLabel}</span> : null}
                </div>
                <span className={`${styles.statusPill} ${row.clean ? styles.statusSaved : isDirty ? styles.statusDirty : styles.statusPending}`}>
                  {row.clean ? '✓ Saved' : isDirty ? 'Unsaved edit' : 'Pending'}
                </span>
              </div>

              <div className={styles.cardBody}>
                {(row.canPickHome || row.canPickAway) && canSave ? (
                  <div className={styles.pickRow}>
                    {row.canPickHome ? (
                      <label className={styles.pickLabel}>
                        <span>Select home player</span>
                        <select
                          value={row.player.id}
                          disabled={locked}
                          aria-label={`Select home player for game ${index + 1}`}
                          onChange={event => pickPlayer(index, 'homeId', event.target.value)}
                          className={styles.pickSelect}
                        >
                          {homeCandidates.map(member => {
                            const roleText = member.roleLabel ?? (member.isHistorical ? 'Former player' : squadSlotLabel(member.slotIndex ?? 0, 'TEAM'));
                            const usedElsewhere = rows.some((other, otherIdx) => otherIdx !== index && other.player.id === member.id);
                            return (
                              <option key={member.id} value={member.id} disabled={usedElsewhere}>
                                {roleText} · {name(member)}{usedElsewhere ? ' (selected)' : ''}
                              </option>
                            );
                          })}
                        </select>
                      </label>
                    ) : null}
                    {row.canPickAway ? (
                      <label className={styles.pickLabel}>
                        <span>Select away player</span>
                        <select
                          value={row.opponent.id}
                          disabled={locked}
                          aria-label={`Select away player for game ${index + 1}`}
                          onChange={event => pickPlayer(index, 'awayId', event.target.value)}
                          className={styles.pickSelect}
                        >
                          {awayCandidates.map(member => {
                            const roleText = member.roleLabel ?? (member.isHistorical ? 'Former player' : squadSlotLabel(member.slotIndex ?? 0, 'TEAM'));
                            const usedElsewhere = rows.some((other, otherIdx) => otherIdx !== index && other.opponent.id === member.id);
                            return (
                              <option key={member.id} value={member.id} disabled={usedElsewhere}>
                                {roleText} · {name(member)}{usedElsewhere ? ' (selected)' : ''}
                              </option>
                            );
                          })}
                        </select>
                      </label>
                    ) : null}
                  </div>
                ) : null}

                <div className={styles.scoreboard}>
                  <label className={styles.sideCol}>
                    <span className={styles.sideTag}>Home</span>
                    <span className={styles.playerName}>{name(row.player)}</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={99}
                      disabled={locked}
                      value={row.edit.home}
                      placeholder="–"
                      aria-label={`Game ${index + 1} home goals: ${name(row.player)}`}
                      onChange={event => update(row.key, row.edit, 'home', event.target.value)}
                      className={styles.scoreInput}
                    />
                  </label>

                  <div className={styles.vsCol} aria-hidden="true">
                    <span className={styles.vsBadge}>VS</span>
                  </div>

                  <label className={styles.sideCol}>
                    <span className={`${styles.sideTag} ${styles.sideTagAway}`}>Away</span>
                    <span className={`${styles.playerName} ${styles.playerNameAway}`}>{name(row.opponent)}</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={99}
                      disabled={locked}
                      value={row.edit.away}
                      placeholder="–"
                      aria-label={`Game ${index + 1} away goals: ${name(row.opponent)}`}
                      onChange={event => update(row.key, row.edit, 'away', event.target.value)}
                      className={styles.scoreInput}
                    />
                  </label>
                </div>

                {canSave ? (
                  <div className={styles.cardFooter}>
                    <button
                      type="button"
                      onClick={() => void saveGame(row)}
                      disabled={locked || row.clean}
                      className={`${styles.saveBtn} ${row.clean ? styles.saveBtnDone : ''}`}
                    >
                      {busy === row.key ? 'Saving...' : row.clean ? `Saved · Game ${index + 1}` : `Save game ${index + 1}`}
                    </button>
                    {isDirty ? (
                      <button
                        type="button"
                        disabled={locked}
                        className={styles.revertBtn}
                        onClick={() => setEdits(current => { const next = { ...current }; delete next[row.key]; return next; })}
                      >
                        Use saved score for game {index + 1}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </fieldset>
          );
        })}
      </div>

      <div role="status" className={styles.aggregateBar}>
        <div className={styles.progressBlock}>
          <span className={styles.dots} aria-hidden="true">
            {Array.from({ length: activeContext.gameCount }).map((_, idx) => (
              <span key={idx} className={`${styles.dot} ${idx < progress.completedGames ? styles.dotDone : ''}`} />
            ))}
          </span>
          <span className={styles.progressText}>{progress.completedGames} of {activeContext.gameCount} games saved</span>
        </div>
        <strong className={styles.totalScore}>Saved total: {progress.homeScore} – {progress.awayScore}</strong>
      </div>

      {allowPenalties ? <div className="min-w-0"><PenaltyInputs home={homeName} away={awayName} /></div> : null}
      {error ? <p role="alert" className="theme-danger text-sm">{error}</p> : null}
      {notice ? <p role="status" className="text-xs font-semibold text-emerald-300">{notice}</p> : null}

      {canSave ? (
        <button type="submit" disabled={locked || !ready} className={styles.submitBtn}>
          {busy === 'fixture' ? 'Finishing fixture...' : canVerify ? 'Verify fixture & update stats' : 'Submit fixture for verification'}
        </button>
      ) : null}
    </form>
  );
}
