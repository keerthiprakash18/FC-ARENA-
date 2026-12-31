'use client';

import type { ReactNode } from 'react';
import { trackGrowthEvent } from '@/lib/growth-attribution';

const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=in.fcarena.app';

export function PlayStoreLink({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={PLAY_STORE_URL}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => trackGrowthEvent('PLAY_STORE_CLICK', '/')}
      className={className}
      style={{
        backgroundColor: 'rgba(56, 189, 248, 0.14)',
        borderColor: 'rgba(125, 211, 252, 0.65)',
        color: '#bae6fd',
      }}
    >
      {children}
    </a>
  );
}
