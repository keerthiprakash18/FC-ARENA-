import { ImageResponse } from 'next/og';

export const runtime = 'nodejs';
export const alt = 'FC ARENA — Football & esports competitions';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px 72px',
          background:
            'radial-gradient(circle at 82% 18%, rgba(212, 175, 55, 0.24), transparent 44%), radial-gradient(circle at 14% 88%, rgba(34, 211, 238, 0.18), transparent 46%), linear-gradient(145deg, #060D14 0%, #0C1722 52%, #102030 100%)',
          color: '#F8FAFC',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '20px',
          }}
        >
          <div
            style={{
              width: '72px',
              height: '72px',
              borderRadius: '20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, #D4AF37 0%, #F5D77A 50%, #9E7C1F 100%)',
              color: '#060D14',
              fontSize: '30px',
              fontWeight: 900,
              letterSpacing: '-0.04em',
              boxShadow: '0 12px 32px rgba(212, 175, 55, 0.28)',
            }}
          >
            FC
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span
              style={{
                fontSize: '26px',
                fontWeight: 800,
                letterSpacing: '0.16em',
                color: '#F5D77A',
              }}
            >
              FC ARENA
            </span>
            <span
              style={{
                fontSize: '15px',
                letterSpacing: '0.26em',
                color: 'rgba(226, 232, 240, 0.72)',
              }}
            >
              PLAY · COMPETE · BELONG
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', maxWidth: '940px' }}>
          <div
            style={{
              display: 'flex',
              alignSelf: 'flex-start',
              padding: '8px 18px',
              borderRadius: '999px',
              border: '1px solid rgba(212, 175, 55, 0.45)',
              background: 'rgba(212, 175, 55, 0.12)',
              color: '#F5D77A',
              fontSize: '16px',
              fontWeight: 700,
              letterSpacing: '0.14em',
            }}
          >
            LIVE MATCHDAY &amp; FANTASY HUB
          </div>
          <div
            style={{
              fontSize: '64px',
              fontWeight: 900,
              lineHeight: 1.06,
              letterSpacing: '-0.03em',
            }}
          >
            Leagues, Tournaments &amp; Arena Fantasy
          </div>
          <div
            style={{
              fontSize: '26px',
              lineHeight: 1.38,
              color: 'rgba(226, 232, 240, 0.8)',
            }}
          >
            Verified results, real-time standings, awards, career stats, and squad battles — built for competitive football communities.
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderTop: '1px solid rgba(148, 163, 184, 0.24)',
            paddingTop: '24px',
            fontSize: '20px',
            color: 'rgba(226, 232, 240, 0.76)',
          }}
        >
          <span style={{ color: '#22D3EE', fontWeight: 700 }}>fcarena.in</span>
          <span>Live Fixtures · Standings · Golden Boot · Fantasy</span>
        </div>
      </div>
    ),
    size,
  );
}
