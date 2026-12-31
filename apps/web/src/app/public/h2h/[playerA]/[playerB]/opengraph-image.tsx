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

function initialsFor(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'FC';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
}

export default async function H2hOpenGraphImage({
  params,
}: {
  params: Promise<{ playerA: string; playerB: string }>;
}) {
  const { playerA, playerB } = await params;
  let nameA = playerA.toUpperCase();
  let nameB = playerB.toUpperCase();
  let codeA = playerA.toUpperCase();
  let codeB = playerB.toUpperCase();
  let winsA = 0;
  let winsB = 0;
  let draws = 0;
  let goalsA = 0;
  let goalsB = 0;
  let total = 0;

  try {
    const res = await fetch(
      `${serverApiBase()}/public/h2h/${encodeURIComponent(playerA)}/${encodeURIComponent(playerB)}`,
      { next: { revalidate: 60 }, signal: AbortSignal.timeout(3000) },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        data?: {
          playerA?: { displayName?: string; playerCode?: string };
          playerB?: { displayName?: string; playerCode?: string };
          summary?: {
            playerAWins?: number;
            playerBWins?: number;
            draws?: number;
            playerAGoals?: number;
            playerBGoals?: number;
            totalMatches?: number;
          };
        };
      };
      nameA = json.data?.playerA?.displayName ?? nameA;
      nameB = json.data?.playerB?.displayName ?? nameB;
      codeA = json.data?.playerA?.playerCode ?? codeA;
      codeB = json.data?.playerB?.playerCode ?? codeB;
      winsA = json.data?.summary?.playerAWins ?? 0;
      winsB = json.data?.summary?.playerBWins ?? 0;
      draws = json.data?.summary?.draws ?? 0;
      goalsA = json.data?.summary?.playerAGoals ?? 0;
      goalsB = json.data?.summary?.playerBGoals ?? 0;
      total = json.data?.summary?.totalMatches ?? 0;
    }
  } catch {
    // Graceful fallback.
  }

  const winPctA = total > 0 ? Math.round((winsA / total) * 100) : 0;
  const winPctB = total > 0 ? Math.round((winsB / total) * 100) : 0;
  const drawPct = total > 0 ? Math.max(0, 100 - winPctA - winPctB) : 0;
  const aLeads = winsA > winsB;
  const bLeads = winsB > winsA;

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '48px 64px',
          background:
            'radial-gradient(circle at 18% 25%, rgba(16, 185, 129, 0.28), transparent 42%), radial-gradient(circle at 82% 25%, rgba(56, 189, 248, 0.30), transparent 44%), linear-gradient(145deg, #040B13 0%, #091829 60%, #050C14 100%)',
          color: '#F8FAFC',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'linear-gradient(135deg, #7DD3FC, #0EA5E9)',
                color: '#050C14',
                fontSize: '20px',
                fontWeight: 900,
              }}
            >
              FC
            </div>
            <span style={{ fontSize: '22px', fontWeight: 800, letterSpacing: '0.16em', color: '#7DD3FC' }}>
              FC ARENA · HEAD TO HEAD
            </span>
          </div>
          <span
            style={{
              fontSize: '17px',
              fontWeight: 800,
              color: '#BAE6FD',
              border: '1px solid rgba(125, 211, 252, 0.4)',
              borderRadius: '999px',
              padding: '8px 18px',
              background: 'rgba(56, 189, 248, 0.12)',
            }}
          >
            {`${total} VERIFIED ${total === 1 ? 'MATCH' : 'MATCHES'}`}
          </span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '20px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '360px' }}>
            <div
              style={{
                width: '86px',
                height: '86px',
                borderRadius: '999px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: aLeads ? '4px solid #34D399' : '3px solid rgba(52, 211, 153, 0.55)',
                background: 'rgba(16, 185, 129, 0.16)',
                fontSize: '30px',
                fontWeight: 900,
                color: '#ECFDF5',
              }}
            >
              {initialsFor(nameA)}
            </div>
            <span style={{ marginTop: '12px', fontSize: '30px', fontWeight: 900, maxWidth: '340px', overflow: 'hidden' }}>
              {nameA}
            </span>
            <span style={{ fontSize: '14px', fontWeight: 700, color: '#94A3B8', marginTop: '2px' }}>{codeA}</span>
            <span style={{ fontSize: '96px', fontWeight: 900, color: '#34D399', lineHeight: 1.05 }}>{winsA}</span>
            <span style={{ fontSize: '15px', fontWeight: 800, color: '#6EE7B7', letterSpacing: '0.16em' }}>
              {aLeads ? 'WINS · LEADING' : 'WINS'}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '210px' }}>
            <div
              style={{
                width: '72px',
                height: '72px',
                borderRadius: '20px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '2px solid rgba(125, 211, 252, 0.55)',
                background: 'rgba(8, 22, 38, 0.9)',
                fontSize: '26px',
                fontWeight: 900,
                color: '#BAE6FD',
              }}
            >
              VS
            </div>
            <span style={{ marginTop: '34px', fontSize: '64px', fontWeight: 900, color: '#E2E8F0', lineHeight: 1.05 }}>
              {draws}
            </span>
            <span style={{ fontSize: '15px', fontWeight: 800, color: '#94A3B8', letterSpacing: '0.16em' }}>
              DRAWS
            </span>
            <span style={{ marginTop: '18px', fontSize: '19px', fontWeight: 800, color: '#7DD3FC' }}>
              {`Goals ${goalsA}–${goalsB}`}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '360px' }}>
            <div
              style={{
                width: '86px',
                height: '86px',
                borderRadius: '999px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: bLeads ? '4px solid #38BDF8' : '3px solid rgba(56, 189, 248, 0.55)',
                background: 'rgba(56, 189, 248, 0.16)',
                fontSize: '30px',
                fontWeight: 900,
                color: '#F0F9FF',
              }}
            >
              {initialsFor(nameB)}
            </div>
            <span style={{ marginTop: '12px', fontSize: '30px', fontWeight: 900, maxWidth: '340px', overflow: 'hidden' }}>
              {nameB}
            </span>
            <span style={{ fontSize: '14px', fontWeight: 700, color: '#94A3B8', marginTop: '2px' }}>{codeB}</span>
            <span style={{ fontSize: '96px', fontWeight: 900, color: '#38BDF8', lineHeight: 1.05 }}>{winsB}</span>
            <span style={{ fontSize: '15px', fontWeight: 800, color: '#7DD3FC', letterSpacing: '0.16em' }}>
              {bLeads ? 'WINS · LEADING' : 'WINS'}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', width: '100%', height: '14px', borderRadius: '999px', overflow: 'hidden', background: 'rgba(255,255,255,0.08)' }}>
            {total > 0 && winPctA > 0 ? <div style={{ width: `${winPctA}%`, height: '100%', background: '#34D399' }} /> : null}
            {total > 0 && drawPct > 0 ? <div style={{ width: `${drawPct}%`, height: '100%', background: '#94A3B8' }} /> : null}
            {total > 0 && winPctB > 0 ? <div style={{ width: `${winPctB}%`, height: '100%', background: '#38BDF8' }} /> : null}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '17px', color: '#CBD5E1' }}>
            <span style={{ fontWeight: 700 }}>{`${winPctA}% · ${drawPct}% · ${winPctB}%`}</span>
            <span style={{ color: '#7DD3FC', fontWeight: 800 }}>fcarena.in · Verified Rivalry Record</span>
          </div>
        </div>
      </div>
    ),
    size,
  );
}
