import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Official Monthly Event Cup',
  description:
    'Free-to-play official FC ARENA community tournament. Check start date, live slots, prizes, rules, and join free.',
  openGraph: {
    title: 'FC ARENA — Official Monthly Event Cup',
    description:
      'Free-to-play official FC ARENA community tournament. Check start date, live slots, prizes, and join free.',
    url: 'https://fcarena.in/event-cup',
    siteName: 'FC ARENA',
    images: [{ url: '/brand/event-cup-trophy-v1.webp', width: 1200, height: 675, alt: 'FC ARENA Event Cup Trophy' }],
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'FC ARENA — Official Monthly Event Cup',
    description: 'Check start date, free slots, prizes, and join the Official Event Cup.',
    images: ['/brand/event-cup-trophy-v1.webp'],
  },
};

export default function EventCupLayout({ children }: { children: React.ReactNode }) {
  return children;
}
