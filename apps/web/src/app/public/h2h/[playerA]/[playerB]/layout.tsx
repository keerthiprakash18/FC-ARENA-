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

export async function generateMetadata({
  params,
}: {
  params: Promise<{ playerA: string; playerB: string }>;
}): Promise<Metadata> {
  const { playerA, playerB } = await params;
  let title = `${playerA.toUpperCase()} vs ${playerB.toUpperCase()} — Head to Head`;
  let description = `Compare verified match history, wins, draws, and goals between ${playerA.toUpperCase()} and ${playerB.toUpperCase()} on FC ARENA.`;

  try {
    const res = await fetch(
      `${serverApiBase()}/public/h2h/${encodeURIComponent(playerA)}/${encodeURIComponent(playerB)}`,
      { next: { revalidate: 60 }, signal: AbortSignal.timeout(2000) },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        data?: {
          playerA?: { displayName?: string };
          playerB?: { displayName?: string };
          summary?: {
            totalMatches?: number;
            playerAWins?: number;
            playerBWins?: number;
            draws?: number;
            playerAGoals?: number;
            playerBGoals?: number;
          };
        };
      };
      const nameA = json.data?.playerA?.displayName;
      const nameB = json.data?.playerB?.displayName;
      const s = json.data?.summary;
      if (nameA && nameB && s) {
        title = `${nameA} vs ${nameB} — Head to Head`;
        description = `${nameA} ${s.playerAWins ?? 0}W – ${s.draws ?? 0}D – ${s.playerBWins ?? 0}W ${nameB} · ${s.totalMatches ?? 0} verified meetings · Goals ${s.playerAGoals ?? 0}–${s.playerBGoals ?? 0} on FC ARENA.`;
      }
    }
  } catch {
    // Graceful fallback to player codes.
  }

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
