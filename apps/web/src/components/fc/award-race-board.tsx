'use client';

import { useState } from 'react';
import { AwardTrophyArt } from './award-trophy-art';
import { FcShowMoreBar } from './fc-filter-bar';
import { FcIcon } from './fc-icons';
import { FcAnimatedBar, FcReveal } from './fc-motion';
import { FcCrest } from './fc-ui';
import { ShareCard } from './share-card';
import styles from './award-race-board.module.css';

export interface AwardRaceEntry {
  id: string;
  name: string;
  detail?: string;
  profileImageUrl?: string | null;
  logoUrl?: string | null;
  position: number;
  matches: number;
  games?: number;
  goals: number;
  goalsPerMatch: number;
  goalsPerGame?: number;
  cleanSheets: number;
  cleanSheetRate?: number;
  goalsAgainstPerMatch: number;
  goalsAgainstPerGame?: number;
}

export function AwardRaceBoard({
  kind,
  entries,
  title,
  entryLabel = 'player',
  initialLimit,
}: {
  kind: 'boot' | 'glove';
  entries: AwardRaceEntry[];
  title?: string;
  entryLabel?: 'player' | 'team' | 'entry';
  initialLimit?: number;
}) {
  const [limit, setLimit] = useState(initialLimit ?? Number.MAX_SAFE_INTEGER);
  const boot = kind === 'boot';
  const leaders = entries.filter((entry) => entry.position === 1).length;
  const award = boot ? 'Golden Boot' : 'Golden Glove';
  const topLeader = entries[0];
  const runnerUp = entries.find((entry) => entry.position > 1);
  const topValue = topLeader ? (boot ? topLeader.goals : topLeader.cleanSheets) : 0;
  const runnerValue = runnerUp ? (boot ? runnerUp.goals : runnerUp.cleanSheets) : 0;
  const leadGap = topLeader && runnerUp ? topValue - runnerValue : 0;
  const topRate = topLeader
    ? boot
      ? `${topLeader.goalsPerGame ?? topLeader.goalsPerMatch} / ${topLeader.games !== undefined ? 'game' : 'match'}`
      : `${topLeader.cleanSheetRate ?? ((topLeader.games ?? topLeader.matches) > 0 ? Number(((topLeader.cleanSheets / (topLeader.games ?? topLeader.matches)) * 100).toFixed(1)) : 0)}% CS`
    : null;
  const visibleEntries = entries.slice(0, limit);

  return (
    <div className={styles.board} data-award={kind}>
      <div className={styles.header}>
        <div>
          {title ? (
            <h3 className={styles.title}>
              <FcIcon name={boot ? 'football' : 'shield'} size={18} />
              {title}
            </h3>
          ) : null}
          <p className={styles.count} role="status">
            All {entries.length} verified {entries.length === 1 ? entryLabel : entryLabel === 'entry' ? 'entries' : `${entryLabel}s`} ranked
          </p>
        </div>
        <span className={styles.live}>
          <span aria-hidden="true" />
          Live race
        </span>
      </div>

      {entries.length ? (
        <>
          <div className="px-3 pt-2">
            <ShareCard
              label={`Share ${award} story`}
              filename={`fc-arena-${kind}-race`}
              eyebrow={title ? `${award} · ${title}` : `${award} Race`}
              title={topLeader ? `${topLeader.name} leads` : `${award} Standings`}
              aspect="story"
              accent="gold"
              shareUrl="https://fcarena.in/awards"
              lines={[
                `Top 5 · ${award}`,
                ...entries.slice(0, 5).map(
                  (e) =>
                    `#${e.position} ${e.name} — ${boot ? `${e.goals} goals` : `${e.cleanSheets} clean sheets`}`,
                ),
              ]}
            />
          </div>
          {topLeader ? (
            <FcReveal className={styles.spotlight} y={8}>
              <div className={styles.spotlightIdentity}>
                <AwardTrophyArt kind={boot ? 'boot' : 'glove'} size={44} />
                <FcCrest
                  name={topLeader.name}
                  imageUrl={topLeader.profileImageUrl ?? topLeader.logoUrl}
                  size="lg"
                />
                <div className={styles.identity}>
                  <span className={styles.spotlightEyebrow}>
                    {leaders > 1 ? `Joint ${award} leader` : `${award} leader`}
                  </span>
                  <p className={styles.spotlightName}>{topLeader.name}</p>
                  {topLeader.detail ? (
                    <p className={styles.spotlightDetail}>{topLeader.detail}</p>
                  ) : null}
                  <div className={styles.spotlightPills}>
                    {topRate ? <span className={styles.spotlightPill}>{topRate}</span> : null}
                    {leadGap > 0 ? (
                      <span className={styles.spotlightPill}>+{leadGap} lead</span>
                    ) : leaders > 1 ? (
                      <span className={styles.spotlightPill}>{leaders}-way tie</span>
                    ) : null}
                  </div>
                </div>
              </div>
              <div className={styles.spotlightStat}>
                <strong>{topValue}</strong>
                <span>{boot ? 'Goals' : 'Clean sheets'}</span>
              </div>
            </FcReveal>
          ) : null}
          <ol className={styles.list} aria-label={`${award} standings`}>
            {visibleEntries.map((entry) => {
              const individualGames = entry.games !== undefined;
              const played = entry.games ?? entry.matches;
              const cleanSheetRate =
                entry.cleanSheetRate ??
                (played > 0 ? Number(((entry.cleanSheets / played) * 100).toFixed(1)) : 0);
              const primaryValue = boot ? entry.goals : entry.cleanSheets;
              const ratio = topValue > 0 ? Math.max(8, Math.round((primaryValue / topValue) * 100)) : 0;
              const stats = [
                { label: 'Matches', value: entry.matches },
                ...(individualGames ? [{ label: 'Games', value: entry.games! }] : []),
                ...(boot
                  ? [
                      {
                        label: individualGames ? 'Goals / game' : 'Goals / match',
                        value: entry.goalsPerGame ?? entry.goalsPerMatch,
                      },
                    ]
                  : [
                      { label: 'Clean sheet rate', value: `${cleanSheetRate}%` },
                      {
                        label: individualGames ? 'Conceded / game' : 'Conceded / match',
                        value: entry.goalsAgainstPerGame ?? entry.goalsAgainstPerMatch,
                      },
                    ]),
              ];

              return (
                <li
                  key={entry.id}
                  className={styles.row}
                  data-leading={entry.position === 1}
                  data-podium={entry.position <= 3}
                  aria-label={`${entry.name}, rank ${entry.position}`}
                >
                  <div className={styles.rowTop}>
                    <span className={styles.rank} aria-label={`Rank ${entry.position}`}>
                      {entry.position}
                    </span>
                    <FcCrest
                      name={entry.name}
                      imageUrl={entry.profileImageUrl ?? entry.logoUrl}
                      size="md"
                    />
                    <div className={styles.identity}>
                      {entry.position === 1 ? (
                        <span className={styles.leader}>
                          {leaders > 1 ? 'Joint leader' : 'Leading the race'}
                        </span>
                      ) : null}
                      <p className={styles.name}>{entry.name}</p>
                      {entry.detail ? <p className={styles.detail}>{entry.detail}</p> : null}
                    </div>
                    <div
                      className={styles.score}
                      role="group"
                      aria-label={`${primaryValue} ${boot ? 'goals' : 'clean sheets'}`}
                    >
                      <strong>{primaryValue}</strong>
                      <span>{boot ? 'Goals' : 'Clean sheets'}</span>
                    </div>
                  </div>
                  {topValue > 0 ? (
                    <div className={styles.barTrack} aria-hidden="true">
                      <FcAnimatedBar
                        ratio={ratio}
                        className={styles.barFill}
                        delay={Math.min(0.24, entry.position * 0.03)}
                      />
                    </div>
                  ) : null}
                  <dl className={styles.stats} data-columns={stats.length}>
                    {stats.map((stat) => (
                      <div key={stat.label}>
                        <dt>{stat.label}</dt>
                        <dd>{stat.value}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              );
            })}
          </ol>
          {entries.length > limit ? (
            <div className="px-3 pb-3">
              <FcShowMoreBar
                shownCount={visibleEntries.length}
                totalCount={entries.length}
                step={15}
                noun={entryLabel === 'team' ? 'teams' : 'players'}
                onShowMore={() => setLimit((prev) => prev + 15)}
                onShowAll={() => setLimit(entries.length)}
              />
            </div>
          ) : null}
        </>
      ) : (
        <div className={styles.empty}>
          <AwardTrophyArt kind={boot ? 'boot' : 'glove'} size={44} />
          <p>No verified results yet</p>
          <span>Confirmed results will populate this race.</span>
        </div>
      )}
    </div>
  );
}
