import { ImageResponse } from 'next/og';

export const runtime = 'nodejs';
export const alt = 'FC ARENA Tournament Preview';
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

interface TournamentOgPayload {
  tournament?: {
    name?: string;
    code?: string;
    status?: string;
    mode?: string;
    format?: string;
    league?: { name?: string; region?: string | null };
  };
  standings?: Array<{
    position: number;
    name: string;
    played: number;
    points: number;
    goalDifference: number;
  }>;
  groups?: Array<{ entries?: Array<unknown> }>;
}

async function fetchTournamentForOg(code: string): Promise<TournamentOgPayload | null> {
  try {
    const res = await fetch(
      `${serverApiBase()}/public/tournaments/${encodeURIComponent(code)}`,
      {
        next: { revalidate: 60 },
        signal: AbortSignal.timeout(3500),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: TournamentOgPayload };
    return json.data ?? null;
  } catch {
    return null;
  }
}

export default async function TournamentOpenGraphImage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const payload = await fetchTournamentForOg(code);
  const tournament = payload?.tournament;
  const title = tournament?.name ?? `Tournament ${code}`;
  const league = tournament?.league?.name ?? 'FC ARENA Competition';
  const region = tournament?.league?.region ? ` · ${tournament.league.region}` : '';
  const status = (tournament?.status ?? 'PUBLIC').toUpperCase();
  const mode = (tournament?.mode ?? 'SOLO').toUpperCase();
  const format = (tournament?.format ?? 'COMPETITION').replaceAll('_', ' ').toUpperCase();
  const topStandings = (payload?.standings ?? []).slice(0, 3);
  const totalEntries =
    payload?.standings?.length ||
    (payload?.groups ?? []).reduce((sum, group) => sum + (group.entries?.length ?? 0), 0);

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '56px 68px',
          background:
            'radial-gradient(circle at 86% 14%, rgba(212, 175, 55, 0.28), transparent 42%), radial-gradient(circle at 12% 90%, rgba(56, 189, 248, 0.18), transparent 44%), linear-gradient(145deg, #050C14 0%, #0C1A2A 55%, #102438 100%)',
          color: '#F8FAFC',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div
              style={{
                width: '56px',
                height: '56px',
                borderRadius: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'linear-gradient(135deg, #D4AF37 0%, #F5D77A 55%, #9E7C1F 100%)',
                color: '#060D14',
                fontSize: '24px',
                fontWeight: 900,
              }}
            >
              FC
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: '22px', fontWeight: 800, letterSpacing: '0.16em', color: '#F5D77A' }}>
                FC ARENA
              </span>
              <span style={{ fontSize: '14px', letterSpacing: '0.18em', color: 'rgba(203, 213, 225, 0.78)' }}>
                {`${league}${region}`}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '12px' }}>
            <div
              style={{
                display: 'flex',
                padding: '8px 18px',
                borderRadius: '999px',
                border: '1px solid rgba(212, 175, 55, 0.5)',
                background: 'rgba(212, 175, 55, 0.14)',
                color: '#F5D77A',
                fontSize: '16px',
                fontWeight: 800,
                letterSpacing: '0.12em',
              }}
            >
              {status}
            </div>
            <div
              style={{
                display: 'flex',
                padding: '8px 18px',
                borderRadius: '999px',
                border: '1px solid rgba(148, 163, 184, 0.35)',
                background: 'rgba(15, 23, 42, 0.6)',
                color: '#E2E8F0',
                fontSize: '16px',
                fontWeight: 700,
                letterSpacing: '0.08em',
              }}
            >
              {`${mode} · ${format}`}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '40px', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: topStandings.length ? '640px' : '980px' }}>
            <div
              style={{
                fontSize: title.length > 28 ? '50px' : '62px',
                fontWeight: 900,
                lineHeight: 1.04,
                letterSpacing: '-0.03em',
              }}
            >
              {title}
            </div>
            <div style={{ fontSize: '23px', color: 'rgba(226, 232, 240, 0.8)' }}>
              {totalEntries > 0
                ? `${totalEntries} competitors · Live verified fixtures, standings & brackets`
                : 'Follow verified fixtures, standings & playoff brackets live on FC ARENA'}
            </div>
          </div>

          {topStandings.length > 0 ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                width: '380px',
                padding: '22px',
                borderRadius: '22px',
                border: '1px solid rgba(212, 175, 55, 0.32)',
                background: 'rgba(7, 17, 28, 0.84)',
              }}
            >
              <div style={{ fontSize: '13px', fontWeight: 800, letterSpacing: '0.18em', color: '#F5D77A' }}>
                TOP STANDINGS
              </div>
              {topStandings.map((row) => (
                <div
                  key={`${row.position}-${row.name}`}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 0',
                    borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
                    fontSize: '19px',
                  }}
                >
                  <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                    <span style={{ color: '#F5D77A', fontWeight: 900, width: '24px' }}>{row.position}</span>
                    <span style={{ color: '#F8FAFC', fontWeight: 700 }}>
                      {row.name.length > 18 ? `${row.name.slice(0, 17)}…` : row.name}
                    </span>
                  </div>
                  <span style={{ color: '#CBD5E1', fontWeight: 800 }}>{`${row.points} PTS`}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderTop: '1px solid rgba(148, 163, 184, 0.22)',
            paddingTop: '20px',
            fontSize: '19px',
            color: 'rgba(203, 213, 225, 0.78)',
          }}
        >
          <span>{`fcarena.in/public/tournaments/${code}`}</span>
          <span style={{ color: '#F5D77A', fontWeight: 700 }}>EA FC Mobile Competitions</span>
        </div>
      </div>
    ),
    size,
  );
}
