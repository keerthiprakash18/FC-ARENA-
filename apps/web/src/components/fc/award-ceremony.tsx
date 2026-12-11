'use client';

import { useEffect, useRef, useState } from 'react';
import { AwardTrophyArt, type AwardTrophyKind } from './award-trophy-art';
import styles from './award-ceremony.module.css';

type Ceremony = 'champion' | 'ballon' | 'boot' | 'glove' | 'season';

const KIND_MAP: Record<Ceremony, AwardTrophyKind> = {
  champion: 'champion',
  ballon: 'ballon',
  boot: 'boot',
  glove: 'glove',
  season: 'playmaker',
};

export function AwardCeremony({
  variant,
  title,
  winner,
  subtitle,
  autoPlay = true,
}: {
  variant: Ceremony;
  title: string;
  winner: string;
  subtitle?: string;
  autoPlay?: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const display = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | null>(null);
  const playedInitial = useRef(false);

  useEffect(() => {
    const stop = () => {
      if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        animation.current?.cancel();
      }
    };
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    document.addEventListener('visibilitychange', stop);
    preference.addEventListener?.('change', stop);
    return () => {
      animation.current?.cancel();
      document.removeEventListener('visibilitychange', stop);
      preference.removeEventListener?.('change', stop);
    };
  }, []);

  function finish() {
    animation.current?.cancel();
    setPlaying(false);
  }

  function play() {
    const frames = {
      champion: [
        { transform: 'translateY(12px) scale(.94)', opacity: 0.25 },
        { transform: 'translateY(-2px) scale(1.03)', opacity: 1, offset: 0.65 },
        { transform: 'translateY(0) scale(1)', opacity: 1 },
      ],
      ballon: [
        { transform: 'rotate(-8deg) scale(.9)', opacity: 0.25 },
        { transform: 'rotate(2deg) scale(1.03)', opacity: 1, offset: 0.65 },
        { transform: 'rotate(0) scale(1)', opacity: 1 },
      ],
      boot: [
        { transform: 'translateX(-14px) scale(.95)', opacity: 0.25 },
        { transform: 'translateX(2px) scale(1.02)', opacity: 1, offset: 0.65 },
        { transform: 'translateX(0) scale(1)', opacity: 1 },
      ],
      glove: [
        { transform: 'scale(.9)', opacity: 0.25 },
        { transform: 'scale(1.03)', opacity: 1, offset: 0.65 },
        { transform: 'scale(1)', opacity: 1 },
      ],
      season: [
        { transform: 'translateY(-8px) scale(.96)', opacity: 0.25 },
        { transform: 'translateY(0) scale(1)', opacity: 1 },
      ],
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !display.current?.animate) return;
    animation.current?.cancel();
    setPlaying(true);
    const running = display.current.animate(frames[variant], {
      duration: 680,
      easing: 'cubic-bezier(.22,.68,.35,1)',
    });
    animation.current = running;
    void running.finished.catch(() => {}).finally(() => {
      if (animation.current !== running) return;
      animation.current = null;
      setPlaying(false);
    });
  }

  useEffect(() => {
    if (!autoPlay || playedInitial.current) return;
    playedInitial.current = true;
    const raf = window.requestAnimationFrame(() => play());
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay, winner]);

  return (
    <div className={styles.ceremony} data-variant={variant} data-playing={playing}>
      <div className={styles.shimmer} aria-hidden="true" />
      <div className={styles.medal} ref={display}>
        <AwardTrophyArt kind={KIND_MAP[variant]} size={52} />
        <div className={styles.copy}>
          <span className={styles.kicker}>{title}</span>
          <strong className={styles.winner}>{winner}</strong>
          {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
        </div>
      </div>
      <button type="button" className={styles.replayBtn} onClick={playing ? finish : play}>
        {playing ? 'Skip' : 'Replay reveal'}
      </button>
    </div>
  );
}
