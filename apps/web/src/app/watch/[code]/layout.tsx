import type { Metadata } from 'next';

const FALLBACK_TITLE = 'Spectator Match Center';
const FALLBACK_DESC = 'Live fixture schedule and verified matchday scores on FC ARENA.';

function serverApiBase() {
  return (
    process.env.API_PROXY_TARGET ??
    process.env.NEXT_PUBLIC_API_URL ??
    (process.env.NODE_ENV === 'production'
      ? 'https://api.fcarena.in/api'
      : 'http://localhost:4000/api')
  ).replace(/\/+$/, '');
}

async function fetchWatchMeta(code: string) {
  try {
    const res = await fetch(
      `${serverApiBase()}/public/tournaments/${encodeURIComponent(code)}`,
      {
        next: { revalidate: 60 },
        signal: AbortSignal.timeout(3500),
      },
    );
    if (!res.ok) return null;
    const payload = (await res.json()) as {
      data?: {
        tournament?: {
          name?: string;
          logoUrl?: string | null;
          league?: { name?: string };
        };
      };
    };
    return payload.data?.tournament ?? null;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string }>;
}): Promise<Metadata> {
  const { code } = await params;
  const tournament = await fetchWatchMeta(code);
  const title = tournament?.name ? `${tournament.name} — Live Matchday` : FALLBACK_TITLE;
  const description = tournament?.name
    ? `Watch verified matchday scores and upcoming fixtures for ${tournament.name} on FC ARENA.`
    : FALLBACK_DESC;
  const images = tournament?.logoUrl
    ? [{ url: tournament.logoUrl, alt: title }]
    : [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'FC ARENA' }];

  return {
    title,
    description,
    openGraph: {
      title: `${title} | FC ARENA`,
      description,
      url: `https://fcarena.in/watch/${encodeURIComponent(code)}`,
      type: 'website',
      images,
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | FC ARENA`,
      description,
      images: images.map((img) => img.url),
    },
  };
}

export default function WatchLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
