'use client';

import Link from 'next/link';
import { AwardTrophyArt } from '@/components/fc/award-trophy-art';
import styles from './personal-award-ranks.module.css';

export interface PersonalAwardRankMetric {
  rank: number | null;
  total: number;
  value: number;
  leaderValue: number;
}

interface PersonalAwardRanksProps {
  tournamentName?: string | null;
  boot: PersonalAwardRankMetric | null;
  glove: PersonalAwardRankMetric | null;
  loading?: boolean;
}

function triggerTickHaptic() {
  try {
    const uiBridge = (
      window as { FC_ARENA_ANDROID_UI?: { haptic?: (kind: string) => void } }
    ).FC_ARENA_ANDROID_UI;
    uiBridge?.haptic?.('tick');
  } catch {
    // Web browsers do not expose the native Android haptic bridge.
  }
}

function rankFillScale(metric: PersonalAwardRankMetric | null): number {
  if (!metric || metric.rank === null) return 0.14;
  if (metric.leaderValue > 0) {
    return Math.max(0.18, Math.min(1, metric.value / metric.leaderValue));
  }
  if (metric.total > 0) {
    return Math.max(0.18, Math.min(1, (metric.total - metric.rank + 1) / metric.total));
  }
  return 0.25;
}

/**
 * Twin sculpted award-rank showcase for the player's live Golden Boot and
 * Golden Glove standings inside the active tournament.
 */
export function PersonalAwardRanks({
  tournamentName,
  boot,
  glove,
  loading = false,
}: PersonalAwardRanksProps) {
  const bootRankLabel = loading
    ? 'Checking…'
    : boot?.rank
      ? `#${boot.rank} Rank`
      : 'Join Race';
  const bootStatLabel = loading
    ? 'Live standings'
    : boot?.rank
      ? `${boot.value} ${boot.value === 1 ? 'Goal' : 'Goals'}`
      : 'Verified goals';

  const gloveRankLabel = loading
    ? 'Checking…'
    : glove?.rank
      ? `#${glove.rank} Rank`
      : 'Join Race';
  const gloveStatLabel = loading
    ? 'Live standings'
    : glove?.rank
      ? `${glove.value} ${glove.value === 1 ? 'Clean Sheet' : 'Clean Sheets'}`
      : 'Clean sheets';

  return (
    <section
      className={styles.showcase}
      aria-label="Personal Honours Rank Showcase"
    >
      <div className={styles.header}>
        <h2 className={styles.heading}>Personal Honours Rank</h2>
        {tournamentName ? (
          <span className={styles.scope}>{tournamentName}</span>
        ) : (
          <Link href="/awards/hall-of-fame" className={styles.scope}>
            Hall of Fame ›
          </Link>
        )}
      </div>

      <div className={styles.grid}>
        <Link
          href="/awards/golden-boot"
          className={`${styles.card} ${styles.bootCard}`}
          onClick={triggerTickHaptic}
        >
          <span className={styles.emblemWrap} aria-hidden="true">
            <AwardTrophyArt kind="boot" size={28} />
          </span>
          <span className={styles.copy}>
            <span className={styles.eyebrow}>Your Golden Boot</span>
            <span className={styles.rankLine}>{bootRankLabel}</span>
            <span className={styles.subStat}>{bootStatLabel}</span>
            <span className={styles.track} aria-hidden="true">
              <span
                className={styles.fillBoot}
                style={{ transform: `scaleX(${rankFillScale(boot)})` }}
              />
            </span>
          </span>
        </Link>

        <Link
          href="/awards/golden-glove"
          className={`${styles.card} ${styles.gloveCard}`}
          onClick={triggerTickHaptic}
        >
          <span className={styles.emblemWrap} aria-hidden="true">
            <AwardTrophyArt kind="glove" size={28} />
          </span>
          <span className={styles.copy}>
            <span className={styles.eyebrow}>Your Golden Glove</span>
            <span className={styles.rankLine}>{gloveRankLabel}</span>
            <span className={styles.subStat}>{gloveStatLabel}</span>
            <span className={styles.track} aria-hidden="true">
              <span
                className={styles.fillGlove}
                style={{ transform: `scaleX(${rankFillScale(glove)})` }}
              />
            </span>
          </span>
        </Link>
      </div>
    </section>
  );
}
