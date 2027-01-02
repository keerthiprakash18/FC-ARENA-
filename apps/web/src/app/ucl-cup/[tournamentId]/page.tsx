'use client';

import { TournamentFormatGuide } from '@/components/tournaments/tournament-format-guide';
import type { TournamentFormatDescription } from '@/lib/tournament-format-guide';
import Link from 'next/link';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { useParams } from 'next/navigation';
import { useState } from 'react';

import { AppShell } from '@/components/app/app-shell';
import { competitionLabel, FcActionRow, FcCrest, FcEmptyState, FcErrorState, FcLoadingScreen, FcPageHeader, FcPanel, FcStatCard, FcStatusBadge } from '@/components/fc/fc-ui';
import { authenticatedRequest, getCurrentUser, type CurrentUser } from '@/lib/auth-client';

interface UclCupTournament {
  id: string;
  name: string;
  code: string;
  description?: string | null;
  logoUrl?: string | null;
  competitionFormat?: string | null;
  formatGuide?: TournamentFormatDescription | null;
  status: string;
  maxEntries: number;
  approvedEntries: number;
  startAt: string | null;
  league?: { id: string; name: string; code: string };
}

const destinations = [
  ['Fixtures', 'Review the official league-phase schedule.', 'fixtures', 'cyan'],
  ['Standings', 'Follow the league table and qualification places.', 'standings', 'emerald'],
  ['Rankings', 'Open UCL Cup player rankings.', 'rankings', 'cyan'],
  ['Stats', 'Explore UCL Cup performance data.', 'stats', 'cyan'],
  ['Playoffs', 'Open the qualification and knockout bracket.', 'playoffs', 'cyan'],
  ['Registration', 'Review tournament registration details.', 'registration', 'slate'],
] as const;

export default function UclCupTournamentPage() {
  const { tournamentId } = useParams<{ tournamentId: string }>();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [tournament, setTournament] = useState<UclCupTournament | null>(null);
  const [loading, setLoading] = useState(true);

  const initialLoad = useRecoverableLoad(async signal => {
    try {
      const [currentUser, response] = await Promise.all([
        getCurrentUser({ signal }),
        authenticatedRequest<{ data: { tournament: UclCupTournament } }>(`/tournaments/${tournamentId}`, { signal }),
      ]);
      if (signal.aborted) return;
      setUser(currentUser);
      setTournament(response.data.tournament);
    } finally { if (!signal.aborted) setLoading(false); }
  }, tournamentId);

  if (initialLoad.error) return <AppShell currentUser={user ?? undefined}><FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} /></AppShell>;
  if (loading || !user) return <AppShell currentUser={user ?? undefined}><FcLoadingScreen label="Loading UCL Cup tournament..." embedded /></AppShell>;
  if (!tournament || tournament.competitionFormat !== 'UCL_CUP') {
    return <AppShell playerName={user.player?.identity?.inGameName}><FcEmptyState title="UCL Cup tournament unavailable" description={'This route is reserved for UCL Cup tournaments.'} actionLabel="Back to UCL Cup" actionHref="/ucl-cup" /></AppShell>;
  }

  const basePath = `/tournaments/${tournament.id}`;
  const leaguePhaseStatus =
    tournament.status === 'COMPLETED'
      ? 'Completed'
      : tournament.status === 'CANCELLED'
        ? 'Cancelled'
        : tournament.status === 'LIVE' || tournament.status === 'IN_PROGRESS'
          ? 'Active'
          : competitionLabel(tournament.status);
  return (
    <AppShell playerName={user.player?.identity?.inGameName}>
      <div className="space-y-7">
        <Link href="/ucl-cup" className="inline-flex text-sm font-black text-[var(--theme-text-secondary)] hover:text-[var(--theme-primary)]">← UCL Cup hub</Link>
        <FcPageHeader eyebrow={tournament.league?.name ?? 'UCL Cup'} title={tournament.name} subtitle={tournament.description || 'A Champions League-style FC ARENA competition with a league phase and playoff finish.'} action={<Link href={basePath} className="theme-primary-button inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-bold">Existing Overview →</Link>} />
        <FcPanel className="overflow-hidden border-[#38bdf8]/30 bg-[#050c14] text-[#f1f5f9]"><div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6" style={{ backgroundImage: 'radial-gradient(ellipse at 92% 0%, rgba(56, 189, 248, 0.24), transparent 58%)' }}><div className="flex items-center gap-4"><FcCrest name={tournament.name} imageUrl={tournament.logoUrl || '/branding/ucl-cup.svg'} size="lg" /><div><p className="font-mono text-[11px] font-semibold text-[#7dd3fc]">{tournament.code}</p><div className="mt-2 flex flex-wrap gap-2"><FcStatusBadge label="UCL_CUP" tone="cyan" /><FcStatusBadge label={tournament.status} tone="emerald" />{tournament.startAt ? <FcStatusBadge label={new Date(tournament.startAt).toLocaleDateString()} tone="slate" /> : null}</div></div></div><p className="text-sm font-semibold text-[#cbd5e1]">{tournament.approvedEntries} approved / {tournament.maxEntries} capacity</p></div></FcPanel>
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="UCL Cup tournament summary"><FcStatCard label="Approved teams" value={tournament.approvedEntries} detail={`Maximum ${tournament.maxEntries}`} /><FcStatCard label="League phase" value={leaguePhaseStatus} detail="Combined UCL table" tone="cyan" /><FcStatCard label="Registration" value={competitionLabel(tournament.status)} detail="Current tournament state" tone="emerald" /><FcStatCard label="Competition" value="UCL Cup" detail="League phase + playoffs" tone="slate" /></section>
        <TournamentFormatGuide guide={tournament.formatGuide} />
        <section><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-medium text-[var(--theme-text-secondary)]">Canonical tournament destinations</p><h2 className="theme-text mt-1 text-xl font-black">Open the UCL Cup views</h2></div><Link href={basePath} className="text-sm font-black text-[var(--theme-primary)]">Tournament overview →</Link></div><div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{destinations.map(([label, description, suffix, tone]) => <FcActionRow key={label} href={`${basePath}/${suffix}`} icon={label === 'Fixtures' ? 'fixtures' : label === 'Standings' ? 'chart' : label === 'Stats' ? 'activity' : label === 'Registration' ? 'clipboard' : label === 'Rankings' ? 'trophy' : 'bracket'} title={label} description={description} tone={tone} />)}</div></section>
      </div>
    </AppShell>
  );
}
