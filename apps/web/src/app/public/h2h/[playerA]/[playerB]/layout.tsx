import type { Metadata } from 'next';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ playerA: string; playerB: string }>;
}): Promise<Metadata> {
  const { playerA, playerB } = await params;
  const title = `${playerA.toUpperCase()} vs ${playerB.toUpperCase()} — Head to Head`;
  const description = `Compare verified match history, wins, draws, and goals between ${playerA.toUpperCase()} and ${playerB.toUpperCase()} on FC ARENA.`;
  const ogUrl = `/public/h2h/${encodeURIComponent(playerA)}/${encodeURIComponent(playerB)}/opengraph-image`;

  return {
    title,
    description,
    openGraph: {
      title: `${title} | FC ARENA`,
      description,
      url: `https://fcarena.in/public/h2h/${encodeURIComponent(playerA)}/${encodeURIComponent(playerB)}`,
      images: [{ url: ogUrl, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | FC ARENA`,
      description,
      images: [ogUrl],
    },
  };
}

export default function PublicH2hLayout({ children }: { children: React.ReactNode }) {
  return children;
}
