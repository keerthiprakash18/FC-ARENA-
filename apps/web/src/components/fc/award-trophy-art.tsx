'use client';

import { useId } from 'react';

export type AwardTrophyKind =
  | 'ballon'
  | 'boot'
  | 'glove'
  | 'champion'
  | 'runner-up'
  | 'third'
  | 'playmaker'
  | 'streak'
  | 'rising';

export function awardArtKindFromType(type: string): AwardTrophyKind {
  const key = type.toUpperCase();
  if (key.includes('BOOT')) return 'boot';
  if (key.includes('GLOVE') || key.includes('DEFENSIVE')) return 'glove';
  if (key.includes('BALLON')) return 'ballon';
  if (key.includes('RUNNER')) return 'runner-up';
  if (key.includes('THIRD')) return 'third';
  if (key.includes('STREAK')) return 'streak';
  if (key.includes('RISING')) return 'rising';
  if (key.includes('BEST_PLAYER') || key.includes('PLAYER_OF')) return 'playmaker';
  return 'champion';
}

const PALETTES: Record<AwardTrophyKind, { a: string; b: string; c: string; rim: string }> = {
  ballon: { a: '#f7dc96', b: '#d9b977', c: '#8a631f', rim: 'rgba(217, 185, 119, 0.35)' },
  boot: { a: '#fde68a', b: '#d9b977', c: '#92671d', rim: 'rgba(217, 185, 119, 0.38)' },
  glove: { a: '#6ee7b7', b: '#10b981', c: '#065f46', rim: 'rgba(16, 185, 129, 0.35)' },
  champion: { a: '#fef08a', b: '#d9b977', c: '#8a631f', rim: 'rgba(217, 185, 119, 0.4)' },
  'runner-up': { a: '#f1f5f9', b: '#94a3b8', c: '#475569', rim: 'rgba(148, 163, 184, 0.35)' },
  third: { a: '#fed7aa', b: '#d97706', c: '#78350f', rim: 'rgba(217, 119, 6, 0.35)' },
  playmaker: { a: '#bae6fd', b: '#38bdf8', c: '#0369a1', rim: 'rgba(56, 189, 248, 0.35)' },
  streak: { a: '#fecaca', b: '#f97316', c: '#9a3412', rim: 'rgba(249, 115, 22, 0.35)' },
  rising: { a: '#e9d5ff', b: '#a855f7', c: '#6b21a8', rim: 'rgba(168, 85, 247, 0.35)' },
};

/**
 * Multi-tone metallic SVG emblem for FC ARENA honours, podiums, and winner reveals.
 */
export function AwardTrophyArt({
  kind,
  size = 48,
  className = '',
}: {
  kind: AwardTrophyKind;
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const gradId = `fc-trophy-grad-${uid}`;
  const shineId = `fc-trophy-shine-${uid}`;
  const palette = PALETTES[kind];

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`fc-trophy-art shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={gradId} x1="12" y1="8" x2="52" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.a} />
          <stop offset="52%" stopColor={palette.b} />
          <stop offset="100%" stopColor={palette.c} />
        </linearGradient>
        <radialGradient id={shineId} cx="35%" cy="28%" r="65%">
          <stop offset="0%" stopColor={palette.rim} />
          <stop offset="100%" stopColor="transparent" />
        </radialGradient>
      </defs>

      <rect x="4" y="4" width="56" height="56" rx="16" fill="#0c1722" stroke={palette.b} strokeOpacity="0.45" strokeWidth="1.5" />
      <rect x="4" y="4" width="56" height="56" rx="16" fill={`url(#${shineId})`} />

      {kind === 'boot' ? (
        <g>
          <path
            d="M17 20h13l3 16 14 7c4 2 4 8-2 8H17c-4 0-5-5-3-9l4-8-1-14Z"
            fill={`url(#${gradId})`}
          />
          <path d="M21 29h10M21 34h12M18 51v4M26 51v4M34 51v4M42 51v4" stroke={palette.a} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M13 24l6-4m-6 9l5-2" stroke={palette.a} strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
        </g>
      ) : null}

      {kind === 'glove' ? (
        <g>
          <path
            d="M23 36V19a3 3 0 0 1 6 0v11V16a3 3 0 0 1 6 0v14V18a3 3 0 0 1 6 0v13V24a3 3 0 0 1 6 0v14c0 9-5 14-12 14h-9c-6 0-11-7-13-13-1-4 4-6 6-2l4 4Z"
            fill={`url(#${gradId})`}
          />
          <rect x="24" y="47" width="17" height="5" rx="2.5" fill={palette.a} opacity="0.9" />
        </g>
      ) : null}

      {kind === 'ballon' ? (
        <g>
          <circle cx="32" cy="27" r="14" fill={`url(#${gradId})`} />
          <path d="m32 18 7 5-2.6 8H27.6L25 23l7-5Z" stroke="#0c1722" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M32 13v5m13 4-6 1m1 13-3-5m-10 5 3-5m-11-8 6-1" stroke="#0c1722" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M25 42h14l2 8H23l2-8Z" fill={`url(#${gradId})`} />
          <rect x="20" y="50" width="24" height="3.5" rx="1.75" fill={palette.a} />
        </g>
      ) : null}

      {kind === 'champion' ? (
        <g>
          <path d="M20 15h24v12c0 8-5 14-12 14s-12-6-12-14V15Z" fill={`url(#${gradId})`} />
          <path d="M20 19h-6c0 7 3 11 7 11M44 19h6c0 7-3 11-7 11" stroke={palette.a} strokeWidth="2.4" strokeLinecap="round" />
          <path d="M29 41h6v7h-6z" fill={palette.b} />
          <rect x="22" y="48" width="20" height="4.5" rx="2" fill={`url(#${gradId})`} />
        </g>
      ) : null}

      {kind === 'runner-up' || kind === 'third' ? (
        <g>
          <path d="M22 12h7l3 10h-6l-4-10ZM42 12h-7l-3 10h6l4-10Z" fill={palette.b} opacity="0.85" />
          <circle cx="32" cy="36" r="14" fill={`url(#${gradId})`} />
          <circle cx="32" cy="36" r="10" stroke="#0c1722" strokeOpacity="0.4" strokeWidth="1.5" />
          <text x="32" y="40.5" textAnchor="middle" fill="#0c1722" fontSize="13" fontWeight="800">
            {kind === 'runner-up' ? '2' : '3'}
          </text>
        </g>
      ) : null}

      {kind === 'playmaker' ? (
        <g>
          <path
            d="m32 13 5.2 10.6 11.7 1.7-8.4 8.2 2 11.6L32 39.6 21.5 45.1l2-11.6-8.4-8.2 11.7-1.7L32 13Z"
            fill={`url(#${gradId})`}
          />
          <circle cx="32" cy="30" r="4.5" fill="#0c1722" />
        </g>
      ) : null}

      {kind === 'streak' ? (
        <g>
          <path
            d="M35 12 19 34h12l-3 18 17-23H33l2-17Z"
            fill={`url(#${gradId})`}
          />
        </g>
      ) : null}

      {kind === 'rising' ? (
        <g>
          <path d="M18 44 29 31l7 6 11-15" stroke={`url(#${gradId})`} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M38 22h9v9" stroke={palette.a} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="29" cy="31" r="3" fill={palette.a} />
          <circle cx="36" cy="37" r="3" fill={palette.a} />
        </g>
      ) : null}
    </svg>
  );
}
