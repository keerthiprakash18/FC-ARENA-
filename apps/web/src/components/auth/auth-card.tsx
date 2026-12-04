import type {
  ReactNode,
} from 'react';

import {
  FcIcon,
} from '@/components/fc/fc-icons';

import {
  FC_ARENA_LOGO_DATA_URI,
} from '@/lib/brand-assets';

import styles from './auth-experience.module.css';

interface AuthCardProps {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
  variant?: 'default' | 'stadium';
}

export function AuthCard({
  eyebrow,
  title,
  description,
  children,
  variant = 'default',
}: AuthCardProps) {
  return (
    <main className={`${styles.experience} ${variant === 'stadium' ? styles.stadium : ''}`}>
      <div className={styles.surface}>
      <section
        className={styles.visualPanel}
        aria-label="FC ARENA football experience"
      >
        <div className={styles.brandTop}>
          <div
            className={styles.logoBadge}
            aria-hidden="true"
          >
            <img
              src={FC_ARENA_LOGO_DATA_URI}
              alt=""
              className={styles.logoImage}
            />
          </div>

          <div>
            <p className={styles.brandName}>
              FC <span>ARENA</span>
            </p>

            <p className={styles.brandMini}>
              PLAY · COMPETE · BELONG
            </p>
          </div>
        </div>

        {variant !== 'stadium' && <div className={styles.hero}>
          <img
            src={FC_ARENA_LOGO_DATA_URI}
            alt="FC ARENA"
            className={styles.heroBrandLogo}
          />

          <p className={styles.kicker}>
            FOOTBALL COMPETITION PLATFORM
          </p>

          <h1 className={styles.headline}>
            MORE THAN A GAME
          </h1>

          <p className={styles.subline}>
            PLAY · COMPETE · BELONG
          </p>

          <p className={styles.supportCopy}>
            Your competition. Your identity. Your arena.
          </p>
        </div>}

        {variant === 'stadium' && <div className={styles.passIdentity}>
          <p className={styles.passKicker}>THE FC ARENA EXPERIENCE</p>
          <p className={styles.passHeadline}>Made for<br />matchday.</p>
          <p className={styles.passCompetitions}>Leagues · Cups · Fantasy</p>
        </div>}

      </section>

      <section className={styles.formPanel}>
        <div className={styles.card}>
          <p className={styles.eyebrow}>
            {eyebrow}
          </p>

          {variant === 'stadium' ? <h1 className={styles.title}>{title}</h1> : <h2 className={styles.title}>{title}</h2>}

          <p className={styles.description}>
            {description}
          </p>

          {children}

          <div className={styles.securityNote}>
            <span
              className={styles.securityIcon}
              aria-hidden="true"
            >
              <FcIcon
                name="lock"
                size={13}
              />
            </span>

            <span>
              Secure FC ARENA player access
            </span>
          </div>
        </div>
      </section>
      </div>
    </main>
  );
}
