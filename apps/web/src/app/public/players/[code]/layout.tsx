import type { Metadata } from 'next';

function serverApiBase() {
  return (
    process.env.API_PROXY_TARGET ??
    process.env.NEXT_PUBLIC_API_URL ??
    (process.env.NODE_ENV === 'production'
      ? 'https://api.fcarena.in/api'
      : 'http://localhost:4000/api')
  ).replace(/\/+$/, '');
}

async function fetchPlayerMeta(code: string) {
  try {
    const res = await fetch(`${serverApiBase()}/public/players/${encodeURIComponent(code)}`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: {
        player?: { displayName?: string; playerCode?: string };
        stats?: { wins?: number; matches?: number; winRate?: number; goalsFor?: number };
      };
    };
    return json.data ?? null;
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
  const payload = await fetchPlayerMeta(code);
  const name = payload?.player?.displayName ?? code;
  const stats = payload?.stats;
  const description = stats
    ? `${name} (${code}) on FC ARENA · ${stats.wins ?? 0} wins in ${stats.matches ?? 0} matches (${stats.winRate ?? 0}% win rate, ${stats.goalsFor ?? 0} goals).`
    : `View ${name} (${code}) verified competitive stats and trophies on FC ARENA.`;
  const ogUrl = `/public/players/${encodeURIComponent(code)}/opengraph-image`;

  return {
    title: `${name} — Player Card`,
    description,
    openGraph: {
      title: `${name} (${code}) | FC ARENA`,
      description,
      url: `https://fcarena.in/public/players/${encodeURIComponent(code)}`,
      type: 'profile',
      images: [{ url: ogUrl, width: 1200, height: 630, alt: `${name} — FC ARENA` }],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${name} (${code}) | FC ARENA`,
      description,
      images: [ogUrl],
    },
  };
}

export default function PublicPlayerLayout({ children }: { children: React.ReactNode }) {
  return children;
}
