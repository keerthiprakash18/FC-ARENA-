'use client';

import type { ReactNode } from 'react';
import { motion } from 'motion/react';

/**
 * Critically damped Apple-design spring defaults (GPU transform + opacity only).
 * Safe for Android WebView (in.fcarena.app) — zero blur or layout animations.
 */
export const FC_SPRING = {
  type: 'spring' as const,
  bounce: 0,
  duration: 0.38,
};

export const FC_EASE_OUT = [0.22, 1, 0.36, 1] as const;

export function FcReveal({
  children,
  delay = 0,
  y = 10,
  className,
}: {
  children: ReactNode;
  delay?: number;
  y?: number;
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 1, y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay, ease: FC_EASE_OUT }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function FcPodiumItem({
  children,
  rank,
  className,
}: {
  children: ReactNode;
  rank: number;
  className?: string;
}) {
  const delay = rank === 1 ? 0.04 : rank === 2 ? 0.1 : 0.16;
  return (
    <motion.div
      initial={{ opacity: 1, y: 10, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ ...FC_SPRING, delay }}
      whileTap={{ scale: 0.985 }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function FcAnimatedBar({
  ratio,
  className,
  delay = 0.06,
}: {
  ratio: number;
  className?: string;
  delay?: number;
}) {
  const clamped = Math.max(0, Math.min(1, ratio / 100));
  return (
    <motion.div
      className={className}
      initial={{ scaleX: 0 }}
      animate={{ scaleX: clamped }}
      transition={{ duration: 0.5, delay, ease: FC_EASE_OUT }}
      style={{ transformOrigin: 'left center' }}
    />
  );
}

/**
 * Lightweight GPU-only score flip animation for Match Room scorelines.
 * Triggers whenever `value` changes without layout thrash.
 */
export function FcScoreFlip({
  value,
  className,
}: {
  value: number | string;
  className?: string;
}) {
  return (
    <motion.span
      key={String(value)}
      initial={{ opacity: 0.35, y: -12, scale: 0.92 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ ...FC_SPRING, duration: 0.32 }}
      className={className}
      style={{ display: 'inline-block' }}
    >
      {value}
    </motion.span>
  );
}
