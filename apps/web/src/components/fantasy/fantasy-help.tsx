'use client';

import { FcPanel } from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import { useFantasy } from './fantasy-boundary';
import type { FantasyRules } from './fantasy-api';
import styles from './fantasy.module.css';

export function FantasyHelp({ rules }: { rules: FantasyRules }) {
  const { replayGuide } = useFantasy();
  const scoring = [
    ['Verified match completed', rules.completed], ['Win', rules.win], ['Draw', rules.draw],
    ['Each goal scored', rules.goal], ['Clean sheet', rules.cleanSheet],
    ['Three or more goals scored', rules.scoringBonus], ['Three or more goals conceded', rules.concededPenalty],
  ] as const;
  return <div className={styles.stack}>
    <FcPanel className={styles.panel}><div className={styles.row}>
      <div><p className={styles.kicker}>Your first round</p><h2 className={styles.sectionTitle}>A little guidance goes a long way.</h2>
        <p className={styles.sectionCopy}>Learn the basics in five short steps, then build at your own pace.</p></div>
      <button type="button" className={styles.button} onClick={replayGuide}><FcIcon name="help" size={18} />Replay the guide</button>
    </div></FcPanel>
    <div className={styles.grid}>
      <FcPanel className={styles.panel}><h2 className={styles.sectionTitle}>Every point, explained</h2>
        <p className={styles.sectionCopy}>Rules {rules.version} · locked for this contest.</p>
        <div className={styles.tableScroll} style={{ marginTop: 18 }}><table className={styles.table}>
          <thead><tr><th>Performance</th><th>Points</th></tr></thead>
          <tbody>{scoring.map(([label, points]) => <tr key={label}><td>{label}</td><td><strong>{points > 0 ? '+' : ''}{points}</strong></td></tr>)}</tbody>
        </table></div>
        <p className={styles.finePrint}>Captain {rules.captainMultiplier}×. Vice-captain takes over when the captain has no eligible appearance. Scores are averaged per eligible fixture to keep unequal schedules fair.</p>
      </FcPanel>
      <FcPanel className={styles.panel}><h2 className={styles.sectionTitle}>What happens next?</h2>
        {[
          ['What am I choosing?', 'Solo: individual competitors. Duo: registered partnerships. Team: complete registered teams. The market uses the official tournament entries, with fair provisional prices for competitors who have limited verified history.'],
          ['How do Duo and Team points work?', 'Duo combines the average verified individual performance with one aggregate result contribution. Team and legacy Duo use verified registration scores. Individual Team goals, forfeits and League Wars are not supported in this scoring version. Scores are normalized per eligible fixture.'],
          ['When does my squad lock?', 'Save your complete squad, captain and vice-captain before the displayed round deadline. Once locked, selections cannot change for that round. Deadlines use your device’s local timezone.'],
          ['When will I see points?', 'Only eligible, officially verified results contribute. Pending results and disputes do not represent live match telemetry. Official corrections can revise finalized standings. A reopened dispute can pause the contest until the organiser reviews and finalizes the affected round again.'],
          ['How do transfers work?', `Team changes follow the contest’s transfer rule (${rules.transferCadence === 'EVERY_5_ROUNDS' ? 'every 5 rounds' : rules.transferCadence === 'EVERY_ROUND' ? 'every round' : 'once every 7 days / weekly lock'}). During locked weeks/rounds your saved squad carries over automatically and keeps earning points${rules.autoCreateRounds === 'CONTINUOUS_WEEKLY' ? ' across every published match until the tournament finishes' : ''}; if any picked entry withdraws, you get a free emergency replacement slot.`],
          ['Can I select myself?', 'When allowed by the contest, organisers and admins can join too, but no manager can select their own Solo entry, Duo partnership or Team. The market labels selections you cannot make.'],
          ['Is there any money involved?', 'Arena Fantasy is free to play. Every M is virtual currency with no monetary or cash redemption value. There are no paid entries or withdrawals.'],
        ].map(([title, copy]) => <details className={styles.details} key={title}><summary>{title}</summary><p>{copy}</p></details>)}
      </FcPanel>
    </div>
  </div>;
}
