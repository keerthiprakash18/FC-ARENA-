'use client';

import { TournamentFormatGuide } from '@/components/tournaments/tournament-format-guide';
import type { TournamentFormatDescription } from '@/lib/tournament-format-guide';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { AppShell } from '@/components/app/app-shell';
import {
  competitionLabel,
  FcActionRow,
  FcCrest,
  FcEmptyState,
  FcLoadingScreen,
  FcPageHeader,
  FcPanel,
  FcStatCard,
  FcStatusBadge,
} from '@/components/fc/fc-ui';
import {
  authenticatedRequest,
  getCurrentUser,
  type CurrentUser,
} from '@/lib/auth-client';

interface EliteCupTournament {
  id: string;
  name: string;
  code: string;
  description?: string | null;
  logoUrl?: string | null;
  format?: string | null;
  competitionFormat?: string | null;
  formatGuide?: TournamentFormatDescription | null;
  status: string;
  visibility?: string;
  maxEntries: number;
  approvedEntries: number;
  startAt: string | null;
  endAt?: string | null;
  league?: {
    id: string;
    name: string;
    code: string;
  };
}

const tournamentDestinations = [
  ['Fixtures', 'Review the official match schedule.', 'fixtures', 'cyan'],
  ['Standings', 'Follow confirmed results and table position.', 'standings', 'emerald'],
  ['Rankings', 'Open tournament player rankings.', 'rankings', 'cyan'],
  ['Stats', 'Explore tournament performance data.', 'stats', 'cyan'],
  ['Playoffs', 'Open the qualification and bracket view.', 'playoffs', 'cyan'],
  ['Registration', 'Review tournament registration details.', 'registration', 'slate'],
  ['Summary', 'Open the official tournament recap.', 'summary', 'emerald'],
] as const;

export default function EliteCupTournamentPage() {
  const { tournamentId } = useParams<{ tournamentId: string }>();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [tournament, setTournament] = useState<EliteCupTournament | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    async function load() {
      try {
        const [currentUser, response] = await Promise.all([
          getCurrentUser(),
          authenticatedRequest<{ data: { tournament: EliteCupTournament } }>(
            `/tournaments/${tournamentId}`,
          ),
        ]);

        setUser(currentUser);
        setTournament(response.data.tournament);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load this Elite Cup tournament. Please retry.',
        );
      } finally {
        setLoading(false);
      }
    }

    void load();
  }, [tournamentId]);

  if (loading) {
    return <FcLoadingScreen label="Loading Elite Cup tournament..." />;
  }

  if (!user || !tournament) {
    return (
      <AppShell currentUser={user ?? undefined} playerName={user?.player?.identity?.inGameName}>
        <FcEmptyState
          title="Elite Cup tournament unavailable"
          description={error || 'This tournament could not be loaded.'}
          actionLabel="Back to Elite Cup"
          actionHref="/elite-cup"
        />
      </AppShell>
    );
  }

  if (tournament.competitionFormat !== 'ELITE_CUP') {
    return (
      <AppShell playerName={user.player?.identity?.inGameName}>
        <FcEmptyState
          title="Not an Elite Cup tournament"
          description="This presentation route is reserved for tournaments tagged with competitionFormat = ELITE_CUP."
          actionLabel="Back to Elite Cup"
          actionHref="/elite-cup"
        />
      </AppShell>
    );
  }

  const basePath = `/tournaments/${tournament.id}`;

  return (
    <AppShell playerName={user.player?.identity?.inGameName}>
      <div className="space-y-7">
        <Link href="/elite-cup" className="inline-flex text-sm font-black text-[var(--theme-text-secondary)] transition hover:text-[var(--theme-primary)]">
          ← Elite Cup hub
        </Link>

        <FcPageHeader
          eyebrow={tournament.league?.name ?? 'Elite Cup'}
          title={tournament.name}
          subtitle={tournament.description || 'An Elite Cup competition presented through the existing FC ARENA tournament services.'}
          action={
            <Link href={basePath} className="theme-primary-button inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-bold">
              Existing Overview →
            </Link>
          }
        />

        <FcPanel className="overflow-hidden border-[#38bdf8]/30 bg-[#050c14] text-[#f1f5f9]">
          <div
            className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
            style={{ backgroundImage: 'radial-gradient(ellipse at 92% 0%, rgba(56, 189, 248, 0.2), transparent 58%)' }}
          >
            <div className="flex items-center gap-4">
              <FcCrest name={tournament.name} imageUrl={tournament.logoUrl} size="lg" />
              <div>
                <p className="font-mono text-[11px] font-semibold text-[#7dd3fc]">{tournament.code}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <FcStatusBadge label="ELITE_CUP" tone="cyan" />
                  <FcStatusBadge label={tournament.status} tone="emerald" />
                  {tournament.startAt ? <FcStatusBadge label={new Date(tournament.startAt).toLocaleDateString()} tone="slate" /> : null}
                </div>
              </div>
            </div>
            <p className="text-sm font-semibold text-[#cbd5e1]">
              {tournament.approvedEntries} approved / {tournament.maxEntries} capacity
            </p>
          </div>
        </FcPanel>

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Elite Cup tournament summary">
          <FcStatCard label="Approved teams" value={tournament.approvedEntries} detail={`Maximum ${tournament.maxEntries}`} />
          <FcStatCard label="Saved format" value={tournament.competitionFormat ? competitionLabel(tournament.competitionFormat) : 'Not set'} detail="Existing tournament setting" tone="cyan" />
          <FcStatCard label="Registration" value={competitionLabel(tournament.status)} detail="Current tournament state" tone="emerald" />
          <FcStatCard label="Competition" value="Elite Cup" detail="Filtered by ELITE_CUP" tone="slate" />
        </section>

        <TournamentFormatGuide guide={tournament.formatGuide} />

        <section>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[var(--theme-text-secondary)]">Canonical tournament destinations</p>
              <h2 className="theme-text mt-1 text-xl font-black">Open the existing FC ARENA views</h2>
            </div>
            <Link href={basePath} className="text-sm font-black text-[var(--theme-primary)]">Tournament overview →</Link>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {tournamentDestinations.map(([label, description, suffix, tone]) => (
              <FcActionRow
                key={label}
                href={`${basePath}/${suffix}`}
                icon={label === 'Fixtures' ? 'fixtures' : label === 'Standings' ? 'chart' : label === 'Stats' ? 'activity' : label === 'Registration' ? 'clipboard' : label === 'Rankings' ? 'trophy' : label === 'Playoffs' ? 'bracket' : 'trophy'}
                title={label}
                description={description}
                tone={tone}
              />
            ))}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
