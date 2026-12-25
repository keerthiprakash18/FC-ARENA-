import type { Metadata } from 'next';

const FALLBACK_TITLE = 'Tournament';
const FALLBACK_DESC = 'Follow live fixtures, verified standings, and bracket results on FC ARENA.';

function serverApiBase() {
  return (
    process.env.API_PROXY_TARGET ??
    process.env.NEXT_PUBLIC_API_URL ??
    (process.env.NODE_ENV === 'production'
      ? 'https://api.fcarena.in/api'
      : 'http://localhost:4000/api')
  ).replace(/\/+$/, '');
}

async function fetchPublicTournamentMeta(code: string) {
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
          status?: string;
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
  const tournament = await fetchPublicTournamentMeta(code);
  const title = tournament?.name ? `${tournament.name}` : FALLBACK_TITLE;
  const league = tournament?.league?.name ? ` · ${tournament.league.name}` : '';
  const description = tournament?.name
    ? `Follow ${tournament.name}${league} fixtures, standings, and verified results on FC ARENA.`
    : FALLBACK_DESC;
  const dynamicOgPath = `/public/tournaments/${encodeURIComponent(code)}/opengraph-image`;
  const images = [{ url: dynamicOgPath, width: 1200, height: 630, alt: `${title} — FC ARENA` }];

  return {
    title,
    description,
    openGraph: {
      title: `${title} | FC ARENA`,
      description,
      url: `https://fcarena.in/public/tournaments/${encodeURIComponent(code)}`,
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

export default function PublicTournamentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
