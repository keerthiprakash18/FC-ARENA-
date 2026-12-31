'use client';

import Link from 'next/link';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { FcCrest } from './fc-ui';
import { FcIcon, type FcIconName } from './fc-icons';

export function PremiumPitch() {
  return <svg className="premium-pitch" viewBox="0 0 600 340" fill="none" aria-hidden="true"><rect x="35" y="35" width="530" height="270" rx="8" /><path d="M300 35v270M35 110h90v120H35m530-120h-90v120h90" /><circle cx="300" cy="170" r="65" /><circle cx="300" cy="170" r="3" /></svg>;
}

export function PremiumHero({ eyebrow, title, description, crest, imageUrl, action, children, className = '', variant = 'feature' }: {
  eyebrow: string; title: string; description?: string; crest?: string; imageUrl?: string | null;
  action?: ReactNode; children?: ReactNode; className?: string; variant?: 'feature' | 'editorial';
}) {
  return <section className={`premium-hero${variant === 'editorial' ? ' premium-hero--editorial' : ''} ${className}`}>
    {variant === 'feature' ? <PremiumPitch /> : null}
    <div className="premium-hero-copy">
      <p className="premium-eyebrow">{eyebrow}</p>
      <div className="premium-hero-identity">
        {crest ? <FcCrest name={crest} imageUrl={imageUrl} size="lg" /> : null}
        <div className="min-w-0"><h1>{title}</h1>{description ? <p className="premium-hero-description">{description}</p> : null}</div>
      </div>
      {children}
    </div>
    {action ? <div className="premium-hero-action">{action}</div> : null}
  </section>;
}

export function PremiumSection({ label, title, href, children, className = '' }: {
  label?: string; title: string; href?: string; children: ReactNode; className?: string;
}) {
  return <section className={`premium-section ${className}`}>
    <div className="premium-section-heading"><div>{label ? <p className="premium-eyebrow">{label}</p> : null}<h2>{title}</h2></div>{href ? <Link className="premium-quiet" href={href}>View all <FcIcon name="chevronRight" size={16} /></Link> : null}</div>
    {children}
  </section>;
}

export function PremiumMatch({ home, away, homeScore, awayScore, label, status, href, action = 'View Match', children }: {
  home: string; away: string; homeScore?: number; awayScore?: number; label: string;
  status?: ReactNode; href?: string; action?: string; children?: ReactNode;
}) {
  return <article className="premium-match">
    <div className="premium-match-meta"><p>{label}</p>{status}</div>
    <div className="premium-match-sides">
      <div className="premium-match-team"><FcCrest name={home} size="lg" /><strong>{home}</strong><span className="theme-secondary-text text-[10px] font-semibold uppercase tracking-wider">Home</span></div>
      <div className="premium-match-score" aria-label={homeScore !== undefined && awayScore !== undefined ? `${homeScore} to ${awayScore}` : 'Versus'}>{homeScore !== undefined && awayScore !== undefined ? <>{homeScore}<span>:</span>{awayScore}</> : <span className="premium-versus">VS</span>}</div>
      <div className="premium-match-team"><FcCrest name={away} size="lg" /><strong>{away}</strong><span className="theme-secondary-text text-[10px] font-semibold uppercase tracking-wider">Away</span></div>
    </div>
    {children || href ? <div className="premium-match-footer">{children}{href ? <Link className="theme-primary-button premium-button" href={href}>{action}<FcIcon name="chevronRight" size={16} /></Link> : null}</div> : null}
  </article>;
}

export function PremiumDestination({ href, icon, title, detail, featured = false }: {
  href: string; icon: FcIconName; title: string; detail: string; featured?: boolean;
}) {
  return <Link className={`premium-destination${featured ? ' is-featured' : ''}`} href={href}><FcIcon name={icon} size={26} /><span><strong>{title}</strong><span>{detail}</span></span><FcIcon name="chevronRight" size={18} /></Link>;
}

export type AwardEmblemKind =
  | 'ballon'
  | 'boot'
  | 'glove'
  | 'trophy'
  | 'runnerUp'
  | 'streak'
  | 'participation'
  | 'risingStar'
  | 'playmaker'
  | 'ranking';

export function awardEmblemKind(type?: string | null): AwardEmblemKind {
  switch ((type ?? '').toUpperCase()) {
    case 'GOLDEN_BOOT':
      return 'boot';
    case 'GOLDEN_GLOVE':
      return 'glove';
    case 'TOURNAMENT_CHAMPION':
      return 'trophy';
    case 'TOURNAMENT_RUNNER_UP':
      return 'runnerUp';
    case 'WINNING_STREAK':
      return 'streak';
    case 'RISING_STAR':
      return 'risingStar';
    case 'TOURNAMENT_PARTICIPATION':
      return 'participation';
    case 'PLAYMAKER':
    case 'TOP_ASSISTS':
      return 'playmaker';
    case 'RANKING':
      return 'ranking';
    default:
      return 'ballon';
  }
}

/**
 * Strips broken Windows-1252/UTF-8 mojibake prefixes (e.g. "ðŸ”¥", "ðŸŽ–", "ðŸ †", "ðŸ¥ˆ")
 * and leading raw OS emojis from persisted honour titles without mutating database rows.
 */
export function cleanHonourTitle(raw: string): string {
  const cleaned = raw
    .replace(
      /^(?:\s*(?:\u00f0\u0178[^\sA-Za-z0-9]{1,3}|\u00e2[^\sA-Za-z0-9]{1,3}|[\uFFFD]+|[\p{Extended_Pictographic}\uFE0F\u200D]+))+/gu,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw.trim();
}

export function AwardEmblem({
  kind = 'ballon',
  className = '',
}: {
  kind?: AwardEmblemKind;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const shieldBg = `fc-shield-bg-${uid}`;
  const shieldRim = `fc-shield-rim-${uid}`;
  const metalPrimary = `fc-metal-primary-${uid}`;
  const metalAccent = `fc-metal-accent-${uid}`;
  const sheen = `fc-sheen-${uid}`;

  const palette: Record<
    AwardEmblemKind,
    { bg1: string; bg2: string; rim1: string; rim2: string; m1: string; m2: string; m3: string; a1: string; a2: string }
  > = {
    boot: { bg1: '#1a1509', bg2: '#090d14', rim1: '#fde68a', rim2: '#9a6b16', m1: '#fff3c4', m2: '#eab308', m3: '#8f5d0a', a1: '#fef08a', a2: '#b45309' },
    glove: { bg1: '#0a1c19', bg2: '#070e12', rim1: '#6ee7b7', rim2: '#b48a2c', m1: '#d1fae5', m2: '#10b981', m3: '#065f46', a1: '#fde68a', a2: '#926213' },
    ballon: { bg1: '#1c1508', bg2: '#090c13', rim1: '#fef08a', rim2: '#9e6f19', m1: '#fffbeb', m2: '#f59e0b', m3: '#92400e', a1: '#fde68a', a2: '#78350f' },
    trophy: { bg1: '#1d1608', bg2: '#090d14', rim1: '#fef08a', rim2: '#a16207', m1: '#fff7d6', m2: '#f5b700', m3: '#92580a', a1: '#fde68a', a2: '#713f12' },
    runnerUp: { bg1: '#141a24', bg2: '#080c12', rim1: '#f1f5f9', rim2: '#64748b', m1: '#ffffff', m2: '#cbd5e1', m3: '#475569', a1: '#e2e8f0', a2: '#334155' },
    streak: { bg1: '#230d0b', bg2: '#0b0c12', rim1: '#fdba74', rim2: '#b91c1c', m1: '#fef08a', m2: '#f97316', m3: '#b91c1c', a1: '#fff7ed', a2: '#ea580c' },
    participation: { bg1: '#0d1b2a', bg2: '#070d15', rim1: '#bae6fd', rim2: '#b48a2c', m1: '#e0f2fe', m2: '#38bdf8', m3: '#0369a1', a1: '#fde68a', a2: '#a16207' },
    risingStar: { bg1: '#101828', bg2: '#080c13', rim1: '#a5f3fc', rim2: '#eab308', m1: '#fef9c3', m2: '#fbbf24', m3: '#0284c7', a1: '#ecfeff', a2: '#06b6d4' },
    playmaker: { bg1: '#0e1925', bg2: '#070c12', rim1: '#fde68a', rim2: '#0284c7', m1: '#fef3c7', m2: '#f59e0b', m3: '#0369a1', a1: '#7dd3fc', a2: '#0284c7' },
    ranking: { bg1: '#0b1b1c', bg2: '#070d12', rim1: '#fde68a', rim2: '#0d9488', m1: '#d1fae5', m2: '#14b8a6', m3: '#0f766e', a1: '#fde68a', a2: '#b45309' },
  };
  const p = palette[kind];

  return (
    <svg
      className={`premium-award-emblem ${className}`}
      viewBox="0 0 100 120"
      fill="none"
      aria-hidden="true"
      style={{ stroke: 'none', filter: 'drop-shadow(0 6px 14px rgba(0,0,0,0.28))' }}
    >
      <defs>
        <linearGradient id={shieldBg} x1="16" y1="8" x2="84" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={p.bg1} />
          <stop offset="1" stopColor={p.bg2} />
        </linearGradient>
        <linearGradient id={shieldRim} x1="12" y1="6" x2="88" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={p.rim1} />
          <stop offset="0.5" stopColor={p.rim2} />
          <stop offset="1" stopColor={p.rim1} />
        </linearGradient>
        <linearGradient id={metalPrimary} x1="22" y1="24" x2="80" y2="90" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={p.m1} />
          <stop offset="0.48" stopColor={p.m2} />
          <stop offset="1" stopColor={p.m3} />
        </linearGradient>
        <linearGradient id={metalAccent} x1="20" y1="20" x2="82" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={p.a1} />
          <stop offset="1" stopColor={p.a2} />
        </linearGradient>
        <linearGradient id={sheen} x1="14" y1="10" x2="64" y2="74" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.24" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Outer sculpted shield */}
      <path
        d="M50 5 91 22v45c0 22-18 39-41 48C27 106 9 89 9 67V22L50 5Z"
        fill={`url(#${shieldRim})`}
      />
      {/* Inner obsidian plate */}
      <path
        d="M50 10.5 85.5 25.5v40.5c0 19-15.5 34-35.5 42.5C30 100 14.5 85 14.5 66V25.5L50 10.5Z"
        fill={`url(#${shieldBg})`}
      />
      {/* Subtle diagonal glass sheen */}
      <path
        d="M50 10.5 85.5 25.5v16L18 82c-2.3-4.9-3.5-10.3-3.5-16V25.5L50 10.5Z"
        fill={`url(#${sheen})`}
      />
      {/* Fine inner hairline */}
      <path
        d="M50 16 80 28.8v36.5c0 15.8-12.9 28.6-30 36-17.1-7.4-30-20.2-30-36V28.8L50 16Z"
        stroke={`url(#${shieldRim})`}
        strokeWidth="0.8"
        strokeOpacity="0.45"
        fill="none"
      />

      {kind === 'boot' ? (
        <g>
          {/* Speed wings behind heel */}
          <path d="M19 52h12l-3 5H17l2-5Zm3 9h9l-2 4h-8l1-4Z" fill={`url(#${metalAccent})`} opacity="0.85" />
          {/* Sculpted golden striker boot */}
          <path
            d="M35 30h14.5c1.5 0 2.6 1.2 2.7 2.7l.7 13.8c.2 3.7 2.4 7 5.8 8.5L78 63.6c4.3 1.9 6.6 6.6 5.2 11.1-.8 2.6-3.2 4.3-5.9 4.3H28.5c-4.5 0-7.5-4.3-6.2-8.6l3.2-10.5 6.8-27.7c.3-1.3 1.4-2.2 2.7-2.2Z"
            fill={`url(#${metalPrimary})`}
          />
          {/* Collar cuff */}
          <path d="M35 30h14.5l.6 7H32.2l1.6-5.2c.3-1.1 1-1.8 1.2-1.8Z" fill={`url(#${metalAccent})`} />
          {/* Soleplate & studs */}
          <path d="M24 76.5h56.5c-.9 3.1-3.6 5.3-7 5.3H29c-2.6 0-4.7-2.1-5-5.3Z" fill="#3a2304" />
          <path d="M29 81.8h4.5l-.8 5.2h-3l-.7-5.2Zm13.5 0H47l-.4 5.2h-3.6l-.5-5.2Zm15 0H62l-.4 5.2h-3.6l-.5-5.2Zm13.5 0h4.5l-1.2 5.2h-3l-.3-5.2Z" fill={`url(#${metalPrimary})`} />
          {/* Laces & sleek speed chevron */}
          <path d="M51 44 45 48m8.5.5-6 4m9 3.5-5.5 3.5" stroke="#5c3605" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M30 68.5 52 57l-3.5 11.5L74 68l-28 5.5H30l0-5Z" fill="#fffbeb" fillOpacity="0.45" />
          {/* Plinth accent */}
          <path d="M30 92h40" stroke={`url(#${shieldRim})`} strokeWidth="1.6" strokeLinecap="round" />
        </g>
      ) : null}

      {kind === 'glove' ? (
        <g>
          {/* Wrist cuff strap */}
          <rect x="35" y="75" width="32" height="11" rx="3" fill={`url(#${metalAccent})`} />
          <path d="M40 80.5h22" stroke="#5c3d07" strokeWidth="1.6" strokeLinecap="round" />
          {/* Goalkeeper glove silhouette */}
          <path
            d="M35 61 29 51c-2.6-4.2-8-1.4-6.2 3.3l7.3 15.8c2.2 4.3 6.5 6.9 11.3 6.9h17.8c7.8 0 13.8-6.4 13.8-14.2V41.5c0-4.4-6.6-4.4-6.6 0v8.5h-1.8V31.5c0-4.6-7.2-4.6-7.2 0v17.2h-1.8V26.5c0-4.8-7.4-4.8-7.4 0v22.2h-1.8V31.5c0-4.6-7.2-4.6-7.2 0V61H35Z"
            fill={`url(#${metalPrimary})`}
          />
          {/* Padded palm shield highlight */}
          <path
            d="M42.5 54c0-2.5 2-4.5 4.5-4.5h11c2.5 0 4.5 2 4.5 4.5v8.5c0 5-4 9-9 9h-2c-5 0-9-4-9-9V54Z"
            fill="#ffffff"
            fillOpacity="0.22"
          />
          {/* Stitching seams */}
          <path d="M42 56h20M45 64h14M52 50v18" stroke="#064e3b" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.7" />
          <path d="M30 92h40" stroke={`url(#${metalAccent})`} strokeWidth="1.6" strokeLinecap="round" />
        </g>
      ) : null}

      {kind === 'ballon' ? (
        <g>
          {/* Crown arc above orb */}
          <path d="M35 28l7 5 8-9 8 9 7-5-3 9H38l-3-9Z" fill={`url(#${metalPrimary})`} />
          {/* Golden football orb */}
          <circle cx="50" cy="56" r="21" fill={`url(#${metalPrimary})`} />
          <circle cx="43" cy="48" r="7" fill="#fffbeb" fillOpacity="0.38" />
          <path
            d="m50 43.5 10.5 7.6-4 12.4h-13l-4-12.4L50 43.5ZM50 35v8.5m19.5 6.3-9 1.3m0 18.8-4-6.4m-13 6.4 4-6.4m-17-13.7 9 1.3"
            stroke="#6e4206"
            strokeWidth="1.6"
            strokeLinejoin="round"
            fill="none"
          />
          <path d="m50 43.5 10.5 7.6-4 12.4h-13l-4-12.4L50 43.5Z" fill="#7c4706" fillOpacity="0.55" />
          {/* Sculpted plinth */}
          <path d="M37 82h26l3 7H34l3-7Z" fill={`url(#${metalAccent})`} />
          <path d="M30 92h40" stroke={`url(#${shieldRim})`} strokeWidth="1.8" strokeLinecap="round" />
        </g>
      ) : null}

      {kind === 'trophy' ? (
        <g>
          {/* Handles */}
          <path d="M31 35h-6c-1 11 4.5 18 12 20m32-20h6c1 11-4.5 18-12 20" stroke={`url(#${metalPrimary})`} strokeWidth="4" strokeLinecap="round" fill="none" />
          {/* Cup bowl */}
          <path d="M31 30h38v16c0 12.5-8.5 22-19 22s-19-9.5-19-22V30Z" fill={`url(#${metalPrimary})`} />
          <path d="M36 33h7v14c0 8 3 13 7 15-8-1-14-8.5-14-18V33Z" fill="#fffbeb" fillOpacity="0.4" />
          {/* Star engraving */}
          <path d="m50 40 2.7 5.5 6.1.9-4.4 4.3 1 6.1L50 53.9l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L50 40Z" fill="#78350f" fillOpacity="0.65" />
          {/* Stem & base */}
          <path d="M46 67h8v12h-8z" fill={`url(#${metalAccent})`} />
          <path d="M36 79h28l3 8H33l3-8Z" fill={`url(#${metalPrimary})`} />
          <path d="M29 91h42" stroke={`url(#${shieldRim})`} strokeWidth="2" strokeLinecap="round" />
        </g>
      ) : null}

      {kind === 'runnerUp' ? (
        <g>
          {/* Tailored ribbon */}
          <path d="M32 24h13l5 22-5 0-13-22Zm36 0H55l-5 22 5 0 13-22Z" fill={`url(#${metalAccent})`} />
          {/* Silver medallion */}
          <circle cx="50" cy="64" r="24" fill={`url(#${metalPrimary})`} />
          <circle cx="50" cy="64" r="18" fill="#1e293b" stroke="#e2e8f0" strokeWidth="1.5" />
          <text x="50" y="72.5" textAnchor="middle" fill="#f8fafc" fontSize="25" fontWeight="800" fontFamily="system-ui, sans-serif">2</text>
          <path d="M31 93h38" stroke={`url(#${shieldRim})`} strokeWidth="1.6" strokeLinecap="round" />
        </g>
      ) : null}

      {kind === 'streak' ? (
        <g>
          {/* Outer championship flame */}
          <path
            d="M52 22c6 12 20 20 20 39 0 14.5-10 25-22 25S28 75.5 28 61c0-8 4-15.5 9-21 0 5.5 2 9.5 5 11.5-1-12 3.5-22 10-29.5Z"
            fill={`url(#${metalPrimary})`}
          />
          {/* Hot golden inner flame */}
          <path
            d="M51 44c4 7 11 11 11 21 0 7.5-5.2 13-12 13s-12-5.5-12-13c0-4.5 2.5-8.5 5.5-11.5 0 3.2 1.2 5.4 3 6.5-.2-6.5 1.5-11.5 4.5-16Z"
            fill={`url(#${metalAccent})`}
          />
          <path d="M30 92h40" stroke={`url(#${shieldRim})`} strokeWidth="1.6" strokeLinecap="round" />
        </g>
      ) : null}

      {kind === 'participation' ? (
        <g>
          {/* Dual honour ribbons */}
          <path d="M39 68 31 92l9-4 5 6 6-24H39Zm22 0 8 24-9-4-5 6-6-24h12Z" fill={`url(#${metalAccent})`} />
          {/* Rosette star seal */}
          <circle cx="50" cy="52" r="22" fill={`url(#${metalPrimary})`} />
          <circle cx="50" cy="52" r="16.5" fill="#0c2238" stroke="#bae6fd" strokeWidth="1.2" />
          <path d="m50 39.5 3.6 7.3 8 1.2-5.8 5.6 1.4 8L50 57.8l-7.2 3.8 1.4-8-5.8-5.6 8-1.2L50 39.5Z" fill={`url(#${metalAccent})`} />
        </g>
      ) : null}

      {kind === 'risingStar' ? (
        <g>
          {/* Ascending comet tail */}
          <path d="M24 84 44 58l10 8L24 84Z" fill={`url(#${metalAccent})`} fillOpacity="0.65" />
          <path d="M34 86 49 65l7 5L34 86Z" fill={`url(#${metalAccent})`} fillOpacity="0.45" />
          {/* Crisp soaring apex star */}
          <path d="m54 24 6.5 14.5L76 40.5 64.5 51 67.5 66.5 54 58.8 40.5 66.5 43.5 51 32 40.5l15.5-2L54 24Z" fill={`url(#${metalPrimary})`} />
          <path d="M54 24v34.8L40.5 66.5 43.5 51 32 40.5l15.5-2L54 24Z" fill="#ffffff" fillOpacity="0.22" />
          <path d="M30 92h40" stroke={`url(#${shieldRim})`} strokeWidth="1.6" strokeLinecap="round" />
        </g>
      ) : null}

      {kind === 'playmaker' ? (
        <g>
          <path d="m30 70 40-32M31 71l38 8M69 39v39" stroke={`url(#${metalPrimary})`} strokeWidth="3.5" strokeLinecap="round" fill="none" />
          <circle cx="30" cy="70" r="8" fill={`url(#${metalPrimary})`} />
          <circle cx="70" cy="38" r="9" fill={`url(#${metalPrimary})`} />
          <circle cx="69" cy="79" r="7.5" fill={`url(#${metalAccent})`} />
          <circle cx="70" cy="38" r="3" fill="#0e1925" />
          <path d="M30 92h40" stroke={`url(#${shieldRim})`} strokeWidth="1.6" strokeLinecap="round" />
        </g>
      ) : null}

      {kind === 'ranking' ? (
        <g>
          <rect x="24" y="61" width="14" height="24" rx="2.5" fill={`url(#${metalAccent})`} fillOpacity="0.72" />
          <rect x="43" y="42" width="14" height="43" rx="2.5" fill={`url(#${metalPrimary})`} />
          <rect x="62" y="53" width="14" height="32" rx="2.5" fill={`url(#${metalPrimary})`} fillOpacity="0.88" />
          <path d="M29 46 47 29l17 9" stroke={`url(#${metalAccent})`} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="m59 38 6 1-1.5-6" stroke={`url(#${metalAccent})`} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M24 90h52" stroke={`url(#${shieldRim})`} strokeWidth="1.8" strokeLinecap="round" />
        </g>
      ) : null}
    </svg>
  );
}

function podiumInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'FC';
  const SegmenterCtor = (
    Intl as unknown as {
      Segmenter?: new (
        locales?: string | string[],
        options?: { granularity: 'grapheme' },
      ) => { segment: (input: string) => Iterable<{ segment: string }> };
    }
  ).Segmenter;
  const words = cleaned.split(/\s+/).filter(Boolean);
  const firstG = (w: string) => {
    if (SegmenterCtor) {
      for (const part of new SegmenterCtor(undefined, { granularity: 'grapheme' }).segment(w)) return part.segment;
    }
    return [...w][0] ?? '';
  };
  if (words.length === 1) {
    if (SegmenterCtor) {
      return [...new SegmenterCtor(undefined, { granularity: 'grapheme' }).segment(words[0])]
        .slice(0, 2)
        .map((p) => p.segment)
        .join('')
        .toUpperCase();
    }
    return [...words[0]].slice(0, 2).join('').toUpperCase();
  }
  return `${firstG(words[0])}${firstG(words[1])}`.toUpperCase();
}

function AnimatedRating({ value, delayMs = 0 }: { value: number; delayMs?: number }) {
  const [display, setDisplay] = useState<string>(() => String(value));
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(String(value));
      return;
    }
    const decimals = Number.isInteger(value) ? 0 : (String(value).split('.')[1]?.length ?? 1);
    let frame = 0;
    const duration = 820;
    let startedAt = 0;
    const timer = window.setTimeout(() => {
      const tick = (now: number) => {
        if (!startedAt) startedAt = now;
        const progress = Math.min(1, (now - startedAt) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        const current = value * eased;
        setDisplay(progress >= 1 ? String(value) : current.toFixed(Math.min(decimals, 1)));
        if (progress < 1) frame = window.requestAnimationFrame(tick);
      };
      frame = window.requestAnimationFrame(tick);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [value, delayMs]);
  return <>{display}</>;
}

export function PremiumPodium({ rows, seasonId }: { rows: readonly {
  position: number; userId: string; fullName: string; inGameName: string | null;
  profileImageUrl: string | null; rating: number; eligible: boolean;
}[]; seasonId: string }) {
  const podium = rows.filter(row => row.eligible && row.position <= 3);
  if (!podium.length) return null;
  const displayRows = podium.length === 3 ? podium.toSorted((a, b) => [2, 1, 3].indexOf(a.position) - [2, 1, 3].indexOf(b.position)) : podium;
  return (
    <section className="ballon-ceremony-stage" aria-label="Season podium">
      <div className="ballon-stage-halo" aria-hidden="true" />
      <div
        className="ballon-gold-podium"
        style={{ gridTemplateColumns: `repeat(${podium.length}, minmax(0, 1fr))` }}
      >
        {displayRows.map((row) => {
          const displayName = row.inGameName || row.fullName;
          const pct = Math.max(0, Math.min(100, Math.round(row.rating)));
          const delayMs = row.position === 1 ? 320 : row.position === 2 ? 180 : 60;
          return (
            <Link
              key={row.userId}
              data-rank={row.position}
              className="ballon-gold-step"
              href={`/awards/ballon/${seasonId}/players/${row.userId}`}
            >
              {row.position === 1 ? (
                <>
                  <span className="ballon-spark ballon-spark--a" aria-hidden="true" />
                  <span className="ballon-spark ballon-spark--b" aria-hidden="true" />
                  <span className="ballon-spark ballon-spark--c" aria-hidden="true" />
                </>
              ) : null}
              <span
                className="mb-2.5 block text-[10px] font-extrabold uppercase tracking-[0.12em]"
                style={{ color: row.position === 1 ? '#FFF1BA' : row.position === 2 ? '#E2E8F0' : '#E0A06D' }}
              >
                {row.position === 1 ? (
                  <>
                    <span className="ballon-crown-badge" aria-hidden="true">♛</span> Leader
                  </>
                ) : row.position === 2 ? '2nd · Silver' : '3rd · Bronze'}
              </span>
              <div className="ballon-orbit-wrap">
                <span className="ballon-orbit-ring" aria-hidden="true" />
                <span className="ballon-orbit-avatar">
                  {row.profileImageUrl ? (
                    <img
                      src={row.profileImageUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    podiumInitials(displayName)
                  )}
                </span>
              </div>
              <strong
                className="mt-2.5 block text-[12px] font-black leading-snug [overflow-wrap:anywhere] sm:text-[15px]"
                style={{ color: '#FFFFFF' }}
              >
                {displayName}
              </strong>
              <span
                className="premium-rating mt-1.5 block font-black tabular-nums leading-none"
                style={{
                  fontSize: row.position === 1 ? '32px' : '24px',
                  color: row.position === 1 ? '#FFF1BA' : '#F8FAFC',
                }}
              >
                <AnimatedRating value={row.rating} delayMs={delayMs} />
              </span>
              <small className="mt-0.5 block text-[10px] font-semibold" style={{ color: '#94A3B8' }}>
                Rating / 100
              </small>
              <div className="ballon-gold-bar-track mx-auto mt-2 max-w-[92px]">
                <div
                  className="ballon-gold-bar-fill"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="ballon-gold-plinth" aria-hidden="true">#{row.position}</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
