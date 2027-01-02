import { useId } from 'react';
import styles from './prestige-kit.module.css';

export interface CompactPrestigeBadge {
  id: string;
  label: string;
  shortLabel: string;
  count: number;
  tone: 'gold' | 'silver' | 'amber' | 'cyan';
}

export interface CompactPrestige {
  tier?: string | null;
  badges?: CompactPrestigeBadge[];
}

function splitGraphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

/**
 * Tamil / Indic / emoji-safe grapheme initials using Intl.Segmenter.
 */
export function graphemeInitials(name: string, max = 2): string {
  const limit = Math.max(1, max);
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'FC';
  const picked =
    words.length === 1
      ? splitGraphemes(words[0]).slice(0, limit)
      : words.slice(0, limit).flatMap((word) => splitGraphemes(word).slice(0, 1));
  return picked.join('').toLocaleUpperCase();
}

function useSvgPrefix(): string {
  const raw = useId();
  return raw.replace(/[^a-zA-Z0-9_-]/g, '');
}

const TONE_CLASS: Record<CompactPrestigeBadge['tone'], string> = {
  gold: styles.toneGold,
  silver: styles.toneSilver,
  amber: styles.toneAmber,
  cyan: styles.toneCyan,
};

export function prestigeTierRingClass(tier?: string | null): string {
  switch (tier) {
    case 'LEGEND':
      return styles.tierRingLegend;
    case 'PODIUM':
      return styles.tierRingPodium;
    case 'CHAMPION':
      return styles.tierRingChampion;
    case 'HONOURED':
      return styles.tierRingHonoured;
    default:
      return '';
  }
}

export function PrestigeEmblem({ id, size = 18 }: { id: string; size?: number }) {
  const p = useSvgPrefix();

  if (id === 'BALLON_WINNER' || id === 'PRESTIGE_GOLD') {
    const gGold = `${p}-bo-g`;
    const gOrb = `${p}-bo-o`;
    return (
      <svg
        className={styles.emblem}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gGold} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fff3c4" />
            <stop offset="38%" stopColor="#f6ce7a" />
            <stop offset="76%" stopColor="#b88424" />
            <stop offset="100%" stopColor="#6e4b10" />
          </linearGradient>
          <radialGradient id={gOrb} cx="36%" cy="30%" r="68%">
            <stop offset="0%" stopColor="#fff8d6" />
            <stop offset="42%" stopColor="#f6d272" />
            <stop offset="82%" stopColor="#a9761d" />
            <stop offset="100%" stopColor="#5e3e0b" />
          </radialGradient>
        </defs>
        <path
          d="M5.6 17.6C3.4 15.8 2.4 13.1 2.8 10.3c.3-.5.9-.5 1.1.1-.1 2.1.6 4.1 2.1 5.6.4.4.3 1.2-.4 1.6zm12.8 0c2.2-1.8 3.2-4.5 2.8-7.3-.3-.5-.9-.5-1.1.1.1 2.1-.6 4.1-2.1 5.6-.4.4-.3 1.2.4 1.6z"
          fill={`url(#${gGold})`}
        />
        <circle cx="12" cy="11.5" r="6.8" fill={`url(#${gOrb})`} stroke="#452d07" strokeWidth="0.6" />
        <polygon points="12,7.9 14.3,9.6 13.4,12.3 10.6,12.3 9.7,9.6" fill="#4f3509" fillOpacity="0.48" />
        <path
          d="M12 7.9V4.8M14.3 9.6l2.9-1.1M13.4 12.3l1.9 2.5M10.6 12.3l-1.9 2.5M9.7 9.6L6.8 8.5"
          stroke="#fff5cc"
          strokeOpacity="0.55"
          strokeWidth="0.65"
          strokeLinecap="round"
        />
        <rect x="8.2" y="18.6" width="7.6" height="2" rx="0.9" fill={`url(#${gGold})`} stroke="#452d07" strokeWidth="0.45" />
      </svg>
    );
  }

  if (id === 'TOURNAMENT_CHAMPION' || id === 'PRESTIGE_CHAMPION') {
    const gGold = `${p}-cr-g`;
    const gGem = `${p}-cr-e`;
    return (
      <svg
        className={styles.emblem}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gGold} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fff3c4" />
            <stop offset="40%" stopColor="#f6ce7a" />
            <stop offset="80%" stopColor="#b58020" />
            <stop offset="100%" stopColor="#6c490d" />
          </linearGradient>
          <linearGradient id={gGem} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#6ee7b7" />
            <stop offset="55%" stopColor="#23815c" />
            <stop offset="100%" stopColor="#0b3d2b" />
          </linearGradient>
        </defs>
        <path
          d="M3.2 17L4.4 7.8l4.4 4.1L12 5.4l3.2 6.5 4.4-4.1L20.8 17H3.2z"
          fill={`url(#${gGold})`}
          stroke="#472f08"
          strokeWidth="0.65"
          strokeLinejoin="round"
        />
        <rect x="3.8" y="17.2" width="16.4" height="2.6" rx="1" fill={`url(#${gGold})`} stroke="#472f08" strokeWidth="0.55" />
        <polygon points="12,11.6 13.9,13.6 12,15.6 10.1,13.6" fill={`url(#${gGem})`} stroke="#fff3c4" strokeWidth="0.5" />
        <circle cx="12" cy="4.4" r="1.2" fill="#fff3c4" />
        <circle cx="4" cy="7.2" r="0.95" fill="#f6ce7a" />
        <circle cx="20" cy="7.2" r="0.95" fill="#f6ce7a" />
      </svg>
    );
  }

  if (id === 'GOLDEN_BOOT' || id === 'PRESTIGE_BOOT') {
    const gShield = `${p}-bt-s`;
    const gRim = `${p}-bt-r`;
    const gBoot = `${p}-bt-b`;
    return (
      <svg
        className={styles.emblem}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gShield} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#3a1c08" />
            <stop offset="100%" stopColor="#120904" />
          </linearGradient>
          <linearGradient id={gRim} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fde68a" />
            <stop offset="50%" stopColor="#fb923c" />
            <stop offset="100%" stopColor="#9a3412" />
          </linearGradient>
          <linearGradient id={gBoot} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fef3c7" />
            <stop offset="45%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#ea580c" />
          </linearGradient>
        </defs>
        <path
          d="M12 2.4L20 5.4v6.2c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V5.4L12 2.4z"
          fill={`url(#${gShield})`}
          stroke={`url(#${gRim})`}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M6.4 13.7l1.8-6h3l.9 3.2 4.6 1.6c.8.3 1.2.9 1.1 1.7H6.4v-.5z"
          fill={`url(#${gBoot})`}
          stroke="#431407"
          strokeWidth="0.45"
          strokeLinejoin="round"
        />
        <path d="M5.7 9.1l3.1.3M5.2 11l2.8.2" stroke="#fde68a" strokeWidth="0.85" strokeLinecap="round" />
        <path d="M7.6 15v1.1M11 15v1.1M14.7 15v1.1M16.8 15v1.1" stroke="#fde68a" strokeWidth="0.9" strokeLinecap="round" />
      </svg>
    );
  }

  if (id === 'GOLDEN_GLOVE' || id === 'PRESTIGE_GLOVE') {
    const gShield = `${p}-gl-s`;
    const gRim = `${p}-gl-r`;
    const gGlove = `${p}-gl-g`;
    return (
      <svg
        className={styles.emblem}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gShield} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#122e42" />
            <stop offset="100%" stopColor="#07121b" />
          </linearGradient>
          <linearGradient id={gRim} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#f1f5f9" />
            <stop offset="50%" stopColor="#7dd3fc" />
            <stop offset="100%" stopColor="#0284c7" />
          </linearGradient>
          <linearGradient id={gGlove} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="55%" stopColor="#bae6fd" />
            <stop offset="100%" stopColor="#38bdf8" />
          </linearGradient>
        </defs>
        <path
          d="M12 2.4L20 5.4v6.2c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V5.4L12 2.4z"
          fill={`url(#${gShield})`}
          stroke={`url(#${gRim})`}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M8.8 16.4v-3.5L7.3 11.4a.9.9 0 011.3-1.2l.9.9V7.5a.8.8 0 011.6 0v2.6h.6V6.8a.8.8 0 011.6 0v3.3h.6V7.2a.8.8 0 011.6 0v3.2h.5V8.4a.75.75 0 011.5 0v4.1c0 2.1-1.3 3.9-3.6 3.9H8.8z"
          fill={`url(#${gGlove})`}
          stroke="#0c2233"
          strokeWidth="0.4"
          strokeLinejoin="round"
        />
        <rect x="8.8" y="16.5" width="6.4" height="1.6" rx="0.5" fill="#7dd3fc" />
      </svg>
    );
  }

  if (id === 'BEST_PLAYER') {
    const gDia = `${p}-bp-d`;
    const gStar = `${p}-bp-s`;
    return (
      <svg
        className={styles.emblem}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gDia} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1e2228" />
            <stop offset="100%" stopColor="#090c10" />
          </linearGradient>
          <linearGradient id={gStar} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fff6d1" />
            <stop offset="45%" stopColor="#f6ce7a" />
            <stop offset="100%" stopColor="#a8731a" />
          </linearGradient>
        </defs>
        <polygon
          points="12,2 21.2,12 12,22 2.8,12"
          fill={`url(#${gDia})`}
          stroke={`url(#${gStar})`}
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <polygon
          points="12,5.6 13.7,10.3 18.4,12 13.7,13.7 12,18.4 10.3,13.7 5.6,12 10.3,10.3"
          fill={`url(#${gStar})`}
        />
        <polygon points="12,8.5 13.1,10.9 15.5,12 13.1,13.1 12,15.5" fill="#fff8d6" fillOpacity="0.45" />
      </svg>
    );
  }

  if (id === 'BALLON_PODIUM' || id === 'PRESTIGE_PODIUM') {
    const gPlat = `${p}-pd-p`;
    const gDisc = `${p}-pd-d`;
    return (
      <svg
        className={styles.emblem}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gPlat} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="45%" stopColor="#cbd5e1" />
            <stop offset="80%" stopColor="#64748b" />
            <stop offset="100%" stopColor="#334155" />
          </linearGradient>
          <radialGradient id={gDisc} cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="100%" stopColor="#0f172a" />
          </radialGradient>
        </defs>
        <circle cx="12" cy="12" r="9.2" fill={`url(#${gDisc})`} stroke={`url(#${gPlat})`} strokeWidth="1.5" />
        <circle cx="12" cy="12" r="6.8" fill="none" stroke={`url(#${gPlat})`} strokeWidth="0.6" strokeDasharray="1.8 1.2" />
        <path
          d="M7 15.2c-1.1-1.3-1.5-3.1-1.1-4.8M17 15.2c1.1-1.3 1.5-3.1 1.1-4.8"
          stroke={`url(#${gPlat})`}
          strokeWidth="1.15"
          strokeLinecap="round"
          fill="none"
        />
        <polygon
          points="12,7.2 13.4,10.5 16.9,10.8 14.2,13.1 15,16.6 12,14.7 9,16.6 9.8,13.1 7.1,10.8 10.6,10.5"
          fill={`url(#${gPlat})`}
        />
      </svg>
    );
  }

  // Fallback prestige shield
  const gDef = `${p}-df-g`;
  return (
    <svg
      className={styles.emblem}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gDef} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f6ce7a" />
          <stop offset="100%" stopColor="#a9761d" />
        </linearGradient>
      </defs>
      <path
        d="M12 2.6L19.6 5.8v5.8c0 4.6-3.2 8-7.6 9.6-4.4-1.6-7.6-5-7.6-9.6V5.8L12 2.6z"
        fill="#14191f"
        stroke={`url(#${gDef})`}
        strokeWidth="1.3"
      />
      <polygon points="12,7.4 13.4,10.5 16.6,10.8 14.1,12.9 14.9,16 12,14.3 9.1,16 9.9,12.9 7.4,10.8 10.6,10.5" fill={`url(#${gDef})`} />
    </svg>
  );
}

export function StoreBadgeEmblem({ id, size = 18 }: { id: string; size?: number }) {
  const p = useSvgPrefix();

  if (
    id === 'BALLON_WINNER' ||
    id === 'PRESTIGE_GOLD' ||
    id === 'TOURNAMENT_CHAMPION' ||
    id === 'PRESTIGE_CHAMPION' ||
    id === 'GOLDEN_BOOT' ||
    id === 'PRESTIGE_BOOT' ||
    id === 'GOLDEN_GLOVE' ||
    id === 'PRESTIGE_GLOVE' ||
    id === 'BEST_PLAYER' ||
    id === 'BALLON_PODIUM' ||
    id === 'PRESTIGE_PODIUM'
  ) {
    return <PrestigeEmblem id={id} size={size} />;
  }

  if (id === 'ARENA_SPARK') {
    const g = `${p}-as-g`;
    return (
      <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={g} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fff6d1" />
            <stop offset="50%" stopColor="#f6ce7a" />
            <stop offset="100%" stopColor="#b58020" />
          </linearGradient>
        </defs>
        <path
          d="M12 2.5l2.2 6.8L21 12l-6.8 2.7L12 21.5l-2.2-6.8L3 12l6.8-2.7L12 2.5z"
          fill={`url(#${g})`}
        />
        <circle cx="18.2" cy="5.8" r="1.2" fill="#fff3c4" />
        <circle cx="5.8" cy="18.2" r="0.9" fill="#f6ce7a" />
      </svg>
    );
  }

  if (id === 'PLAYMAKER' || id === 'TITLE_PLAYMAKER') {
    const g = `${p}-pm-g`;
    return (
      <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={g} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#e0f2fe" />
            <stop offset="48%" stopColor="#38bdf8" />
            <stop offset="100%" stopColor="#0369a1" />
          </linearGradient>
        </defs>
        <polygon points="12,3 20.5,12 12,21 3.5,12" fill="#0d2536" stroke={`url(#${g})`} strokeWidth="1.4" />
        <path d="M7.5 14.5c2.2-3.4 6.2-4.6 9.2-3.8" fill="none" stroke={`url(#${g})`} strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="16.4" cy="10.7" r="1.6" fill="#e0f2fe" />
        <circle cx="7.6" cy="14.5" r="1.3" fill="#38bdf8" />
      </svg>
    );
  }

  if (id === 'CLINICAL_FINISHER') {
    const g = `${p}-cf-g`;
    return (
      <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={g} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fef3c7" />
            <stop offset="45%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#ea580c" />
          </linearGradient>
        </defs>
        <circle cx="12" cy="12" r="8.8" fill="#2a1306" stroke={`url(#${g})`} strokeWidth="1.2" strokeOpacity="0.85" />
        <path d="M13.5 4.2L7.3 13h4.2l-1 6.8L16.7 11h-4.2l1-6.8z" fill={`url(#${g})`} />
      </svg>
    );
  }

  if (id === 'IRON_WALL') {
    const g = `${p}-iw-g`;
    return (
      <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={g} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="50%" stopColor="#94a3b8" />
            <stop offset="100%" stopColor="#334155" />
          </linearGradient>
        </defs>
        <path
          d="M12 2.5L20 5.6v6.2c0 4.9-3.4 8.3-8 9.8-4.6-1.5-8-4.9-8-9.8V5.6L12 2.5z"
          fill="#1b2430"
          stroke={`url(#${g})`}
          strokeWidth="1.4"
        />
        <path d="M12 4.6v14.8M6.5 9.5h11" stroke={`url(#${g})`} strokeWidth="1.1" strokeOpacity="0.8" />
      </svg>
    );
  }

  if (id === 'DERBY_KING' || id === 'TITLE_DERBY_KING') {
    const gGold = `${p}-dk-g`;
    const gEm = `${p}-dk-e`;
    return (
      <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={gGold} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fff3c4" />
            <stop offset="50%" stopColor="#f6ce7a" />
            <stop offset="100%" stopColor="#b58020" />
          </linearGradient>
          <linearGradient id={gEm} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#14533c" />
            <stop offset="100%" stopColor="#071f16" />
          </linearGradient>
        </defs>
        <path
          d="M12 2.4L20 5.5v6.1c0 4.9-3.4 8.4-8 10-4.6-1.6-8-5.1-8-10V5.5L12 2.4z"
          fill={`url(#${gEm})`}
          stroke={`url(#${gGold})`}
          strokeWidth="1.35"
        />
        <path
          d="M7.2 15.2l.8-5.3 2.5 2.4L12 8.2l1.5 4.1L16 9.9l.8 5.3H7.2z"
          fill={`url(#${gGold})`}
        />
        <rect x="7.8" y="15.8" width="8.4" height="1.3" rx="0.5" fill={`url(#${gGold})`} />
      </svg>
    );
  }

  if (id === 'TITLE_TACTICIAN') {
    const g = `${p}-tt-g`;
    return (
      <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={g} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#e0f2fe" />
            <stop offset="100%" stopColor="#60a5fa" />
          </linearGradient>
        </defs>
        <rect x="3.2" y="3.2" width="17.6" height="17.6" rx="4.2" fill="#132236" stroke={`url(#${g})`} strokeWidth="1.3" />
        <path d="M7.5 16.5l4.5-9 4.5 9M7.5 12h9" fill="none" stroke={`url(#${g})`} strokeWidth="1.15" strokeLinecap="round" strokeOpacity="0.82" />
        <circle cx="12" cy="7.5" r="1.6" fill="#e0f2fe" />
        <circle cx="7.5" cy="16.5" r="1.4" fill="#93c5fd" />
        <circle cx="16.5" cy="16.5" r="1.4" fill="#93c5fd" />
      </svg>
    );
  }

  if (id === 'TITLE_UNBEATEN') {
    const g = `${p}-tu-g`;
    return (
      <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={g} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#f5f3ff" />
            <stop offset="50%" stopColor="#f6ce7a" />
            <stop offset="100%" stopColor="#c084fc" />
          </linearGradient>
        </defs>
        <circle cx="12" cy="12" r="8.8" fill="#1d1429" stroke={`url(#${g})`} strokeWidth="1.3" />
        <polygon points="12,5.6 13.7,10.1 18.5,10.4 14.8,13.4 16,18 12,15.3 8,18 9.2,13.4 5.5,10.4 10.3,10.1" fill={`url(#${g})`} />
      </svg>
    );
  }

  if (id.startsWith('SHARE_')) {
    const g = `${p}-sh-g`;
    const isGold = id === 'SHARE_GOLD_FOIL';
    const isEmerald = id === 'SHARE_EMERALD_GLOW';
    const top = isGold ? '#fff3c4' : isEmerald ? '#a7f3d0' : '#f1f5f9';
    const mid = isGold ? '#f6ce7a' : isEmerald ? '#34d399' : '#94a3b8';
    const bg = isGold ? '#261b07' : isEmerald ? '#09241b' : '#141921';
    return (
      <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={g} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={top} />
            <stop offset="100%" stopColor={mid} />
          </linearGradient>
        </defs>
        <rect x="5" y="2.6" width="14" height="18.8" rx="2.4" fill={bg} stroke={`url(#${g})`} strokeWidth="1.35" />
        <path d="M5 14.5L19 6.5" stroke={`url(#${g})`} strokeWidth="0.9" strokeOpacity="0.45" />
        <circle cx="12" cy="9.6" r="2.6" fill={`url(#${g})`} />
        <rect x="8.2" y="14.4" width="7.6" height="1.4" rx="0.7" fill={`url(#${g})`} />
        <rect x="9.6" y="17.1" width="4.8" height="1.1" rx="0.55" fill={`url(#${g})`} fillOpacity="0.65" />
      </svg>
    );
  }

  if (id.startsWith('FLAIR_')) {
    const g = `${p}-fl-g`;
    const isGold = id === 'FLAIR_GOLD_RING';
    const isEmerald = id === 'FLAIR_EMERALD_SPARK';
    const c1 = isGold ? '#fff3c4' : isEmerald ? '#a7f3d0' : '#e0f2fe';
    const c2 = isGold ? '#d9b977' : isEmerald ? '#10b981' : '#38bdf8';
    const bg = isGold ? '#261c08' : isEmerald ? '#09241b' : '#0b2234';
    return (
      <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={g} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={c1} />
            <stop offset="100%" stopColor={c2} />
          </linearGradient>
        </defs>
        <circle cx="12" cy="12" r="8.6" fill={bg} stroke={`url(#${g})`} strokeWidth="1.6" />
        <circle cx="12" cy="12" r="4.6" fill="none" stroke={`url(#${g})`} strokeWidth="1.1" strokeOpacity="0.8" />
        <circle cx="12" cy="12" r="2" fill={`url(#${g})`} />
      </svg>
    );
  }

  if (id.startsWith('PITCH_')) {
    const g = `${p}-pt-g`;
    const isGold = id === 'PITCH_GOLD_ARENA';
    const isClassic = id === 'PITCH_CLASSIC_STRIPE';
    const turfA = isGold ? '#2c2711' : isClassic ? '#1a6638' : '#0f3d2e';
    const turfB = isGold ? '#19170b' : isClassic ? '#14542e' : '#09271e';
    const line = isGold ? '#f6ce7a' : isClassic ? '#bbf7d0' : '#6ee7b7';
    return (
      <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={g} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={turfA} />
            <stop offset="50%" stopColor={turfB} />
            <stop offset="100%" stopColor={turfA} />
          </linearGradient>
        </defs>
        <rect x="2.8" y="4.2" width="18.4" height="15.6" rx="2.4" fill={`url(#${g})`} stroke={line} strokeWidth="1.25" />
        <path d="M12 4.2v15.6" stroke={line} strokeWidth="0.9" strokeOpacity="0.78" />
        <circle cx="12" cy="12" r="2.8" fill="none" stroke={line} strokeWidth="0.9" strokeOpacity="0.82" />
      </svg>
    );
  }

  // Fallback geometric FC Arena crest
  const gCard = `${p}-fc-g`;
  return (
    <svg className={styles.emblem} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <defs>
        <linearGradient id={gCard} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f6ce7a" />
          <stop offset="100%" stopColor="#9e7a34" />
        </linearGradient>
      </defs>
      <polygon
        points="8,2.8 16,2.8 21.2,8 21.2,16 16,21.2 8,21.2 2.8,16 2.8,8"
        fill="#0c1722"
        stroke={`url(#${gCard})`}
        strokeWidth="1.35"
      />
      <polygon points="12,7 15.6,12 12,17 8.4,12" fill={`url(#${gCard})`} />
    </svg>
  );
}

export function PrestigeCrestRow({
  prestige,
  max = 3,
  compact = false,
  className = '',
}: {
  prestige?: CompactPrestige | null;
  max?: number;
  compact?: boolean;
  className?: string;
}) {
  const badges = prestige?.badges?.slice(0, Math.max(0, max)) ?? [];
  if (badges.length === 0) return null;

  return (
    <div
      className={`${styles.crestRow} ${compact ? styles.crestRowCompact : ''} ${className}`.trim()}
      aria-label="Earned competitive honours"
    >
      {badges.map((badge) => (
        <span
          key={badge.id}
          title={badge.label}
          aria-label={badge.label}
          className={`${styles.crestChip} ${compact ? styles.crestChipCompact : ''} ${TONE_CLASS[badge.tone] ?? styles.toneGold}`}
        >
          <PrestigeEmblem id={badge.id} size={compact ? 12 : 14} />
          {compact ? (
            badge.count > 1 ? <span className={styles.crestCount}>×{badge.count}</span> : null
          ) : (
            <span>{badge.shortLabel}</span>
          )}
        </span>
      ))}
    </div>
  );
}

const FLAIR_META: Record<string, { label: string; short: string; cls: string }> = {
  FLAIR_GOLD_RING: { label: 'Gold Ring', short: 'Gold', cls: styles.flairGold },
  FLAIR_EMERALD_SPARK: { label: 'Emerald Spark', short: 'Emerald', cls: styles.flairEmerald },
  FLAIR_SKY_GLOW: { label: 'Skyline Glow', short: 'Sky', cls: styles.flairSky },
};

export function FlairTag({
  chatFlair,
  compact = false,
}: {
  chatFlair?: string | null;
  compact?: boolean;
}) {
  const meta = chatFlair ? FLAIR_META[chatFlair] : undefined;
  if (!meta || !chatFlair) return null;

  return (
    <span
      title={meta.label}
      className={`${styles.flairTag} ${compact ? styles.flairTagCompact : ''} ${meta.cls}`}
    >
      <StoreBadgeEmblem id={chatFlair} size={compact ? 11 : 13} />
      <span>{compact ? meta.short : meta.label}</span>
    </span>
  );
}
