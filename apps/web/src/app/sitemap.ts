import type { MetadataRoute } from 'next';

const BASE_URL = 'https://fcarena.in';

const staticPublicRoutes: Array<{
  path: string;
  changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
  priority: number;
}> = [
  { path: '/', changeFrequency: 'weekly', priority: 1 },
  { path: '/public/tournaments', changeFrequency: 'daily', priority: 0.9 },
  { path: '/about', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/help', changeFrequency: 'monthly', priority: 0.6 },
  { path: '/privacy', changeFrequency: 'yearly', priority: 0.4 },
  { path: '/terms', changeFrequency: 'yearly', priority: 0.4 },
];

function serverApiBase() {
  return (
    process.env.API_PROXY_TARGET ??
    process.env.NEXT_PUBLIC_API_URL ??
    (process.env.NODE_ENV === 'production'
      ? 'https://api.fcarena.in/api'
      : 'http://localhost:4000/api')
  ).replace(/\/+$/, '');
}

async function fetchPublicTournamentCodes(): Promise<
  Array<{ code: string; updatedAt?: string }>
> {
  try {
    const res = await fetch(`${serverApiBase()}/public/tournaments?limit=50`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as {
      data?: {
        tournaments?: Array<{ code?: string; updatedAt?: string }>;
      };
    };
    return (payload.data?.tournaments ?? [])
      .filter((item): item is { code: string; updatedAt?: string } => Boolean(item.code))
      .map((item) => ({ code: item.code, updatedAt: item.updatedAt }));
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const entries: MetadataRoute.Sitemap = staticPublicRoutes.map((route) => ({
    url: `${BASE_URL}${route.path}`,
    lastModified: now,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));

  const tournaments = await fetchPublicTournamentCodes();
  for (const tournament of tournaments) {
    const parsedDate = tournament.updatedAt ? new Date(tournament.updatedAt) : now;
    entries.push({
      url: `${BASE_URL}/public/tournaments/${encodeURIComponent(tournament.code)}`,
      lastModified: Number.isNaN(parsedDate.getTime()) ? now : parsedDate,
      changeFrequency: 'daily',
      priority: 0.8,
    });
  }

  return entries;
}
