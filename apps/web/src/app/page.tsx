import type { Metadata } from 'next';
import Link from 'next/link';
import { HomeSessionRedirect } from '@/components/auth/home-session-redirect';
import { PublicTournamentsPreview } from '@/components/public/public-tournaments-preview';
import { PlayStoreLink } from '@/components/public/play-store-link';
import { FC_ARENA_LOGO_DATA_URI } from '@/lib/brand-assets';

export const metadata: Metadata = {
  title: 'FC ARENA | EA FC Mobile Tournament & League Manager',
  description:
    'Run EA FC Mobile tournaments, leagues, playoff brackets, screenshot OCR result verification, standings, Ballon d’Or awards, and fantasy contests in one global arena.',
  keywords: [
    'EA FC Mobile tournament manager',
    'FC Mobile league standings',
    'football esports bracket maker',
    'FC ARENA',
    'OCR match result verification',
    'fantasy football tournament',
  ],
  alternates: {
    canonical: 'https://fcarena.in',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
  openGraph: {
    type: 'website',
    url: 'https://fcarena.in',
    siteName: 'FC ARENA',
    title: 'FC ARENA | EA FC Mobile Tournament & League Manager',
    description:
      'Run EA FC Mobile tournaments, leagues, playoff brackets, OCR-verified results, standings, awards, and fantasy contests worldwide.',
    images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'FC ARENA — EA FC Mobile Tournament Platform' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'FC ARENA | EA FC Mobile Tournament & League Manager',
    description:
      'Run EA FC Mobile tournaments, leagues, playoff brackets, OCR-verified results, standings, awards, and fantasy contests worldwide.',
    images: ['/opengraph-image'],
  },
};

const platformFeatures = [
  ['01', 'OCR Result Verification', 'Upload match screenshots and verify scores faster with fewer disputes.'],
  ['02', 'Auto Standings & Brackets', 'Round Robin, Group Stage, Knockout, and UCL-style playoff flows built in.'],
  ['03', 'Ballon d’Or & Awards', 'Track Golden Boot races, seasonal awards, hall of fame, and career stats.'],
  ['04', 'Arena Fantasy & League War', 'Pick fantasy squads, challenge rival leagues, and share matchday cards.'],
] as const;

export default function Home() {
  return (
    <>
      <HomeSessionRedirect />

      <main className="fc-public-home min-h-screen">
        <header className="fc-public-home-header mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-5 py-5 sm:px-8 lg:px-10">
          <Link href="/" className="flex min-w-0 items-center gap-3">
            <span className="theme-brand-mark grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-xl border">
              <img src={FC_ARENA_LOGO_DATA_URI} alt="" className="h-full w-full object-cover" />
            </span>
            <span className="min-w-0">
              <span className="fc-display block whitespace-nowrap text-lg font-bold tracking-[-0.03em] text-white">
                FC <span className="text-[#7dd3fc]">ARENA</span>
              </span>
              <span className="hidden whitespace-nowrap text-[10px] font-semibold tracking-[0.16em] text-[#9fb1c2] sm:block">
                EA FC MOBILE ESPORTS
              </span>
            </span>
          </Link>

          <nav className="flex shrink-0 items-center gap-2" aria-label="Public navigation">
            <span className="hidden sm:inline-flex">
              <Link href="/public/tournaments" className="theme-secondary-button premium-button whitespace-nowrap">
                Tournaments
              </Link>
            </span>
            <Link href="/login" className="theme-secondary-button premium-button whitespace-nowrap !px-3 !text-xs sm:!px-4 sm:!text-sm">Sign In</Link>
            <Link href="/register" className="theme-primary-button premium-button whitespace-nowrap !px-3 !text-xs sm:!px-4 sm:!text-sm">Create Account</Link>
          </nav>
        </header>

        <section className="mx-auto grid w-full max-w-7xl gap-8 px-5 pb-12 pt-8 sm:px-8 sm:pb-16 sm:pt-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(360px,0.9fr)] lg:items-center lg:px-10 lg:pt-14">
          <div className="fc-public-home-copy min-w-0">
            <p className="premium-eyebrow">GLOBAL EA FC MOBILE PLATFORM</p>
            <h1 className="mt-4 max-w-4xl text-[clamp(38px,6.8vw,74px)] font-semibold leading-[0.98] tracking-[-0.055em] text-white">
              Your football world,
              <span className="block text-[#7dd3fc]">built to compete.</span>
            </h1>
            <p className="mt-6 max-w-2xl text-base leading-7 text-[#c4d0dd] sm:text-lg">
              Organize leagues and tournaments, verify match results with screenshot OCR, automate standings and playoff brackets, and build a permanent player career across communities worldwide.
            </p>

            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/register" prefetch={false} className="theme-primary-button premium-button">
                Enter the Arena <span aria-hidden="true">→</span>
              </Link>
              <PlayStoreLink className="inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 text-sm font-semibold transition hover:brightness-110">
                <span aria-hidden="true">▶</span> Get it on Google Play
              </PlayStoreLink>
              <Link href="/public/tournaments" prefetch={false} className="theme-secondary-button premium-button">
                Browse Tournaments
              </Link>
            </div>

            <div className="mt-10 flex flex-wrap gap-x-6 gap-y-3 text-xs font-semibold uppercase tracking-[0.12em] text-[#9fb1c2]">
              <span>SOLO / DUO / TEAM</span>
              <span>OCR Results</span>
              <span>Playoff Brackets</span>
              <span>Ballon d&apos;Or</span>
              <span>Fantasy</span>
            </div>
          </div>

          <div className="fc-public-home-feature w-full min-w-0">
            <div className="premium-home-feature-art" aria-hidden="true" />
            <div className="relative z-10">
              <div className="flex items-center justify-between gap-3">
                <p className="premium-eyebrow">LIVE MATCHDAY PREVIEW</p>
                <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-200">
                  Verified
                </span>
              </div>

              <div className="mt-4 rounded-2xl border border-white/10 bg-[#07111c]/85 p-4">
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#9fb1c2]">
                  Champion Series · Semi-Final
                </p>
                <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 text-center">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">Madrid XI</p>
                    <p className="text-[11px] text-[#9fb1c2]">1st Seed</p>
                  </div>
                  <div className="whitespace-nowrap rounded-xl border border-[#38bdf8]/40 bg-[#38bdf8]/12 px-4 py-1.5 font-mono text-2xl font-black tracking-tight text-[#bae6fd] shadow-[0_0_24px_rgba(56,189,248,0.18)]">
                    3 – 1
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">City Pulse</p>
                    <p className="text-[11px] text-[#9fb1c2]">4th Seed</p>
                  </div>
                </div>
              </div>

              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {platformFeatures.map(([number, title, detail]) => (
                  <div key={number} className="fc-public-home-feature-row">
                    <span>{number}</span>
                    <div>
                      <strong>{title}</strong>
                      <small>{detail}</small>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <PublicTournamentsPreview />

        <footer className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-4 border-t border-white/10 px-5 py-8 text-xs text-[#9fb1c2] sm:px-8 lg:px-10">
          <p>FC ARENA · Global EA FC Mobile Tournament &amp; Community Platform</p>
          <div className="flex flex-wrap gap-5">
            <Link href="/public/tournaments" className="hover:text-white">Tournaments</Link>
            <Link href="/about" className="hover:text-white">About</Link>
            <Link href="/help" className="hover:text-white">Help</Link>
            <Link href="/privacy" className="hover:text-white">Privacy</Link>
            <Link href="/terms" className="hover:text-white">Terms</Link>
          </div>
        </footer>
      </main>
    </>
  );
}
