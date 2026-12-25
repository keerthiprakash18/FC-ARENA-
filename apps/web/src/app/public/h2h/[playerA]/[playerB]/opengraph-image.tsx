import { ImageResponse } from 'next/og';

export const runtime = 'nodejs';
export const alt = 'FC ARENA Head to Head';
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

export default async function H2hOpenGraphImage({
  params,
}: {
  params: Promise<{ playerA: string; playerB: string }>;
}) {
  const { playerA, playerB } = await params;
  let nameA = playerA.toUpperCase();
  let nameB = playerB.toUpperCase();
  let winsA = 0;
  let winsB = 0;
  let draws = 0;
  let total = 0;

  try {
    const res = await fetch(
      `${serverApiBase()}/public/h2h/${encodeURIComponent(playerA)}/${encodeURIComponent(playerB)}`,
      { next: { revalidate: 60 }, signal: AbortSignal.timeout(3000) },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        data?: {
          playerA?: { displayName?: string };
          playerB?: { displayName?: string };
          summary?: { playerAWins?: number; playerBWins?: number; draws?: number; totalMatches?: number };
        };
      };
      nameA = json.data?.playerA?.displayName ?? nameA;
      nameB = json.data?.playerB?.displayName ?? nameB;
      winsA = json.data?.summary?.playerAWins ?? 0;
      winsB = json.data?.summary?.playerBWins ?? 0;
      draws = json.data?.summary?.draws ?? 0;
      total = json.data?.summary?.totalMatches ?? 0;
    }
  } catch {
    // Graceful fallback.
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
            'radial-gradient(circle at 18% 20%, rgba(16, 185, 129, 0.2), transparent 40%), radial-gradient(circle at 82% 20%, rgba(56, 189, 248, 0.22), transparent 42%), linear-gradient(145deg, #050C14 0%, #0C1A2A 60%, #10253A 100%)',
          color: '#F8FAFC',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '22px', fontWeight: 800, letterSpacing: '0.16em', color: '#F5D77A' }}>FC ARENA · HEAD TO HEAD</span>
          <span style={{ fontSize: '18px', fontWeight: 700, color: '#CBD5E1' }}>{`${total} VERIFIED MATCHES`}</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '24px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '380px' }}>
            <span style={{ fontSize: '38px', fontWeight: 900 }}>{nameA}</span>
            <span style={{ fontSize: '110px', fontWeight: 900, color: '#34D399' }}>{winsA}</span>
            <span style={{ fontSize: '16px', fontWeight: 700, color: '#94A3B8', letterSpacing: '0.16em' }}>WINS</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <span style={{ fontSize: '28px', fontWeight: 900, color: '#F5D77A' }}>VS</span>
            <span style={{ fontSize: '72px', fontWeight: 900, color: '#CBD5E1' }}>{draws}</span>
            <span style={{ fontSize: '16px', fontWeight: 700, color: '#94A3B8', letterSpacing: '0.16em' }}>DRAWS</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '380px' }}>
            <span style={{ fontSize: '38px', fontWeight: 900 }}>{nameB}</span>
            <span style={{ fontSize: '110px', fontWeight: 900, color: '#38BDF8' }}>{winsB}</span>
            <span style={{ fontSize: '16px', fontWeight: 700, color: '#94A3B8', letterSpacing: '0.16em' }}>WINS</span>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid rgba(148, 163, 184, 0.2)', paddingTop: '20px', fontSize: '18px', color: '#CBD5E1' }}>
          <span>fcarena.in</span>
          <span style={{ color: '#F5D77A', fontWeight: 700 }}>Verified Rivalry Record</span>
        </div>
      </div>
    ),
    size,
  );
}
