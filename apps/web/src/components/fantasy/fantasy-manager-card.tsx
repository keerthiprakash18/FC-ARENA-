import { FcCrest } from '@/components/fc/fc-ui';
import { FcPodiumItem } from '@/components/fc/fc-motion';
import { fantasyPoints, type FantasyLeaderboard } from './fantasy-api';
import styles from './fantasy.module.css';

interface ManagerCardProps {
  managerName: string; imageUrl?: string | null; squadName: string; roundName: string;
  status: 'Draft' | 'Unsaved changes' | 'Saved' | 'Locked' | 'No squad saved'; points: number | null;
  totalPoints: number | null; captainName?: string; viceCaptainName?: string;
}

export function FantasyManagerCard({ managerName, imageUrl, squadName, roundName, status, points, totalPoints, captainName, viceCaptainName }: ManagerCardProps) {
  const closed = status === 'Locked' || status === 'No squad saved';
  return <section className={styles.managerCard} aria-label="Your fantasy manager card">
    <div className={styles.row}><span className={styles.managerEyebrow}>FC ARENA · FANTASY MANAGER</span><span className={styles.managerStatus}>{status}</span></div>
    <div className={styles.managerIdentity}><FcCrest name={managerName} imageUrl={imageUrl} size="lg" /><div><h2>{managerName}</h2><p className={styles.managerSquadName}>Squad · <strong>{squadName || 'Give your squad a name'}</strong></p><p className={styles.managerRoundName}>{roundName}</p></div></div>
    <dl className={styles.managerScores}><div><dt>Round points</dt><dd>{points === null ? '—' : fantasyPoints(points)}</dd></div><div><dt>Tournament points</dt><dd>{totalPoints === null ? '—' : fantasyPoints(totalPoints)}</dd></div></dl>
    <div className={styles.managerArmbands}><span><b>C · 2×</b><span>{captainName ?? (closed ? 'Not selected' : 'Choose a captain')}</span></span><span><b>VC</b><span>{viceCaptainName ?? (closed ? 'Not selected' : 'Choose a vice-captain')}</span></span></div>
  </section>;
}

export function FantasyLeadingManagers({ rows, onViewTeam }: { rows: FantasyLeaderboard['rows']; onViewTeam?: (entryId: string) => void }) {
  const podium = rows.slice(0, 3);
  const slotClass = (rank: number) => rank === 1 ? styles.podiumSlot1 : rank === 2 ? styles.podiumSlot2 : styles.podiumSlot3;
  return <section className={styles.managerGrid} aria-label="Leading fantasy managers">{podium.map((row) => <FcPodiumItem key={row.entryId} rank={row.rank} className={slotClass(row.rank)}><article className={styles.standingCard} data-me={row.isMe} data-rank={row.rank}>
    <div className={styles.row}><span className={styles.rankMedal} data-rank={row.rank}>{row.rank === 1 ? '#1 Leader' : `Rank ${row.rank}`}</span>{row.isMe && <strong className={styles.standingYou}>You</strong>}</div>
    <div className={styles.standingIdentity}><FcCrest name={row.managerName} imageUrl={row.managerImageUrl} size="md" /><div><h3>{row.managerName}</h3><p>{row.squadName}</p></div></div>
    <dl className={styles.standingScore}><div><dt>Verified points</dt><dd>{fantasyPoints(row.points)}</dd></div><div><dt>Deduction</dt><dd>{row.transferPenalty ? `−${fantasyPoints(row.transferPenalty)}` : '—'}</dd></div></dl>
    {onViewTeam && <button type="button" className={styles.viewTeamBtn} onClick={() => onViewTeam(row.entryId)}>View team</button>}
  </article></FcPodiumItem>)}</section>;
}
