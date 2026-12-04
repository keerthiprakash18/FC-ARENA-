import type { ReactNode } from 'react';
import { FantasyBoundary } from '@/components/fantasy/fantasy-boundary';

export default function FantasyLayout({ children }: { children: ReactNode }) {
  return <FantasyBoundary>{children}</FantasyBoundary>;
}
