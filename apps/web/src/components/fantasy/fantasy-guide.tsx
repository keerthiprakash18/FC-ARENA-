'use client';

import { useEffect, useRef, useState } from 'react';
import { FcDialog } from '@/components/fc/fc-dialog';
import { FcIcon, type FcIconName } from '@/components/fc/fc-icons';
import styles from './fantasy.module.css';

const GUIDE_VERSION = 'arena-v1';
const steps: Array<{ title: string; copy: string; action: string; icon: FcIconName }> = [
  { title: 'Your eye for the game. Your squad.', icon: 'football',
    copy: 'Back real FC ARENA competitors in a free fantasy contest. Their verified tournament results earn your squad points. You do not need to play any extra matches.',
    action: 'Start with a tournament contest you can join.' },
  { title: 'Build within your budget', icon: 'team',
    copy: 'Use your virtual budget to select players in Solo, partnerships in Duo, or complete teams in Team contests. Every contest shows its squad size. Your own tournament entry cannot be selected.',
    action: 'Open the market, compare verified form, then add your picks.' },
  { title: 'Choose who leads', icon: 'award',
    copy: 'Give one pick the captain armband for 2× points. Choose a different vice-captain as cover: they inherit the multiplier if your captain has no eligible appearance in the round.',
    action: 'Set Captain and Vice-captain, review your squad, then save.' },
  { title: 'Save before the deadline', icon: 'lock',
    copy: 'A round groups official tournament fixtures. Selections lock at its deadline. Points follow verified results, so a pending or disputed result is not a live score. Corrections can change standings.',
    action: 'Check the round and its local-time deadline before saving.' },
  { title: 'Follow points. Plan your next move.', icon: 'leaderboard',
    copy: 'Compare your round and tournament standings. When the next round opens, review availability and make transfers. Check the free allowance and any points deduction before confirming.',
    action: 'You are ready. Your next action is always shown beside your squad.' },
];

export function FantasyGuide({ userId, replay = 0 }: { userId: string; replay?: number }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const initialReplay = useRef(replay);
  const key = `fc-arena:fantasy-guide:${GUIDE_VERSION}:${userId}`;
  useEffect(() => {
    let seen = false;
    try { seen = localStorage.getItem(key) === 'seen'; } catch { /* Private mode still supports the guide. */ }
    setStep(0); setOpen(!seen);
  }, [key]);
  useEffect(() => {
    if (replay === initialReplay.current) return;
    initialReplay.current = replay;
    setStep(0); setOpen(true);
  }, [replay]);
  function close() {
    try { localStorage.setItem(key, 'seen'); } catch { /* Persistence is optional. */ }
    setOpen(false);
  }
  // Browser/Android Back dismisses the guide before leaving the current screen.
  useEffect(() => {
    if (!open) return;
    const original = window.location.href;
    let pushed = false;
    let popped = false;
    // Defer one tick so a Strict Mode effect rehearsal never adds a history entry.
    const timer = window.setTimeout(() => {
      window.history.pushState({ ...window.history.state, fantasyGuide: key }, '', original);
      pushed = true;
    }, 0);
    const back = () => { popped = true; try { localStorage.setItem(key, 'seen'); } catch {} setOpen(false); };
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('popstate', back);
      window.clearTimeout(timer);
      if (pushed && !popped && window.history.state?.fantasyGuide === key) window.history.back();
    };
  }, [open, key]);
  const current = steps[step];
  return <FcDialog open={open} title={current.title} description={current.copy}
    confirmLabel={step === steps.length - 1 ? 'Let’s build my squad' : 'Next'} cancelLabel="Skip guide"
    onCancel={close} onConfirm={() => { if (step === steps.length - 1) close(); else setStep(value => value + 1); }}
    className={styles.guide}>
    <div className={styles.guideTop} aria-label={`Step ${step + 1} of ${steps.length}`}>
      <span className={styles.guideIcon}><FcIcon name={current.icon} size={26} /></span>
      <div className={styles.guideProgress}>{steps.map((_, i) => <span key={i} data-active={i <= step} />)}</div>
      <span>{step + 1} / {steps.length}</span>
    </div>
    <div key={step} className={styles.guideStep}>
      <p className={styles.nextAction}><FcIcon name="chevronRight" size={18} />{current.action}</p>
      {step === 2 && <div className={styles.example}>
        <span className={styles.kicker}>Example only · Solo rules</span>
        <p>A captain wins 3–0</p>
        <div className={styles.exampleEquation}><span>23 <small>base points</small></span><b>× 2</b><strong>46 <small>captain points</small></strong></div>
        <small>Completion 2 + win 5 + goals 9 + clean sheet 4 + scoring bonus 3.</small>
      </div>}
      {step > 0 && <button type="button" className={styles.textButton} onClick={() => setStep(value => value - 1)}>← Previous step</button>}
    </div>
    <p className={styles.finePrint}>Free to play. Virtual currency has no cash value. Replay this guide from Rules & help.</p>
    <span className="sr-only" role="status">{`Step ${step + 1}: ${current.title}`}</span>
  </FcDialog>;
}
