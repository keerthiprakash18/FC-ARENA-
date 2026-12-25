import { ImageResponse } from 'next/og';

export const runtime = 'nodejs';
export const alt = 'FC ARENA Player Card';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

function serverApiBase() {
  return (
    process.env.API_PROXY_TARGET ??
    process.env.NEXT_PUBLIC_API_URL ??
    (process.env.NODE_ENV === 'production'
      ? 'https://api.fcarena.in/api'
      : 'http://localhost:4000/api')
  ).replace(/\/+$/, '');
}

export default async function PlayerOpenGraphImage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  let displayName = code;
  let matches = 0;
  let wins = 0;
  let goalsFor = 0;
  let winRate = 0;
  let trophies = 0;

  try {
    const res = await fetch(`${serverApiBase()}/public/players/${encodeURIComponent(code)}`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: {
          player?: { displayName?: string };
          stats?: { matches?: number; wins?: number; goalsFor?: number; winRate?: number; achievements?: number };
        };
      };
      displayName = json.data?.player?.displayName ?? code;
      matches = json.data?.stats?.matches ?? 0;
      wins = json.data?.stats?.wins ?? 0;
      goalsFor = json.data?.stats?.goalsFor ?? 0;
      winRate = json.data?.stats?.winRate ?? 0;
      trophies = json.data?.stats?.achievements ?? 0;
    }
  } catch {
    // Graceful fallback card.
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '60px 72px',
          background:
            'radial-gradient(circle at 85% 15%, rgba(212, 175, 55, 0.28), transparent 44%), linear-gradient(145deg, #050C14 0%, #0C1A2A 60%, #10253A 100%)',
          color: '#F8FAFC',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div style={{ width: '56px', height: '56px', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F5D77A', color: '#050C14', fontSize: '24px', fontWeight: 900 }}>FC</div>
            <span style={{ fontSize: '22px', fontWeight: 800, letterSpacing: '0.16em', color: '#F5D77A' }}>FC ARENA</span>
          </div>
          <span style={{ fontSize: '18px', fontWeight: 700, color: '#CBD5E1', letterSpacing: '0.14em' }}>{code.toUpperCase()}</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
          <div style={{ fontSize: displayName.length > 22 ? '56px' : '68px', fontWeight: 900, letterSpacing: '-0.03em' }}>
            {displayName}
          </div>
          <div style={{ display: 'flex', gap: '20px' }}>
            {[
              ['MATCHES', String(matches)],
              ['WINS', String(wins)],
              ['WIN RATE', `${winRate}%`],
              ['GOALS', String(goalsFor)],
              ['TROPHIES', String(trophies)],
            ].map(([label, value]) => (
              <div
                key={label}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  padding: '20px 28px',
                  borderRadius: '20px',
                  border: '1px solid rgba(245, 215, 122, 0.32)',
                  background: 'rgba(7, 17, 28, 0.85)',
                  minWidth: '175px',
                }}
              >
                <span style={{ fontSize: '44px', fontWeight: 900, color: '#F5D77A' }}>{value}</span>
                <span style={{ fontSize: '14px', fontWeight: 700, color: '#94A3B8', letterSpacing: '0.14em', marginTop: '6px' }}>{label}</span>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid rgba(148, 163, 184, 0.2)', paddingTop: '20px', fontSize: '18px', color: '#CBD5E1' }}>
          <span>{`fcarena.in/public/players/${code.toUpperCase()}`}</span>
          <span style={{ color: '#F5D77A', fontWeight: 700 }}>Verified Career Card</span>
        </div>
      </div>
    ),
    size,
  );
}
