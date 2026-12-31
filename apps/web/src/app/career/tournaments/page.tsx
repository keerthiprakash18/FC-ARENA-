"use client";

import { useCareerData, careerHref, type CareerScopeData } from '@/lib/career-scope';
import { CareerLeagueFilter } from '@/components/career/career-league-filter';

import Link from "next/link";
import { useState } from "react";

import { AppShell } from "@/components/app/app-shell";
import { BackHeader } from "@/components/app/back-header";
import { CareerNavigation } from "@/components/career/career-navigation";
import {
  FcEmptyState,
  FcErrorState,
  FcLoadingScreen,
  FcPanel,
  FcStatCard,
  FcStatusBadge,
} from "@/components/fc/fc-ui";


interface TournamentHistory {
  tournament: {
    id: string;
    name: string;
    code: string;
    status: string;

    league: {
      id: string;
      name: string;
    };
  };

  registration: {
    id: string;
    entryName: string | null;
    status: string;
  };

  statistics: {
    matches: number;
    wins: number;
    draws: number;
    losses: number;
    goalsFor: number;
    goalsAgainst: number;
    goalDifference: number;
    form: string;
  };
}

interface CareerData extends CareerScopeData {
  profile: {
    fullName: string;
    identity: {
      inGameName: string;
    } | null;
  };

  tournamentHistory: TournamentHistory[];
}

export default function CareerTournamentsPage() {
  const { user, career, leagueId, error, retry } = useCareerData<CareerData>();
  const [archive, setArchive] = useState("ALL");


  if(error) return <AppShell><FcErrorState message={error} onRetry={retry} /></AppShell>;
  if (!user || !career) {
    return <FcLoadingScreen label="Loading Tournament History..." />;
  }

  const playerName =
    career.profile.identity?.inGameName || career.profile.fullName;

  const entries = career.tournamentHistory.filter(entry => archive === "ALL" || (archive === "COMPLETED" ? entry.tournament.status === "COMPLETED" : entry.tournament.status !== "COMPLETED" && entry.tournament.status !== "CANCELLED"));
  return (
    <AppShell playerName={playerName}>
      <div className="space-y-6">
        <BackHeader
          backHref={careerHref('/career', leagueId)}
          backLabel="Career Stats"
          eyebrow="Player Career"
          title="Tournament History"
          subtitle="Your performance record separated by competition."
        />

        <CareerNavigation />
        <CareerLeagueFilter data={career} />
        <label className="fc-field-label">Competition archive<select className="theme-input rounded-xl border p-3" value={archive} onChange={event=>setArchive(event.target.value)}><option value="ALL">All competitions</option><option value="ACTIVE">Current competitions</option><option value="COMPLETED">Completed competitions</option></select></label>

        {entries.length === 0 ? (
          <FcEmptyState
            title="No Tournament history"
            description="Your approved Tournament entries will appear here."
            actionLabel="Open Tournaments"
            actionHref="/tournaments"
          />
        ) : (
          <section className="grid gap-4 lg:grid-cols-2">
            {entries.map((entry) => (
              <FcPanel key={entry.registration.id} className="p-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-[11px] font-black uppercase tracking-[0.16em] text-[var(--theme-primary)]">
                      {entry.tournament.league.name}
                    </p>

                    <h2 className="mt-2 text-xl font-black">
                      {entry.tournament.name}
                    </h2>

                    <p className="mt-1 font-mono text-[10px] theme-muted">
                      {entry.tournament.code}
                    </p>
                  </div>

                  <FcStatusBadge
                    label={entry.tournament.status}
                    tone={
                      entry.tournament.status === "COMPLETED"
                        ? "emerald"
                        : "cyan"
                    }
                  />
                </div>

                <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <FcStatCard label="MP" value={entry.statistics.matches} />

                  <FcStatCard
                    label="W"
                    value={entry.statistics.wins}
                    tone="emerald"
                  />

                  <FcStatCard
                    label="D"
                    value={entry.statistics.draws}
                    tone="slate"
                  />

                  <FcStatCard
                    label="L"
                    value={entry.statistics.losses}
                    tone="red"
                  />
                </div>

                <p className="mt-4 text-xs text-[var(--theme-text-secondary)]">
                  Goals {entry.statistics.goalsFor}
                  {" · "}
                  GD {entry.statistics.goalDifference > 0 ? "+" : ""}
                  {entry.statistics.goalDifference}
                  {" · "}
                  Form {entry.statistics.form || "—"}
                </p>

                <Link
                  href={`/tournaments/${entry.tournament.id}`}
                  className="mt-4 inline-flex text-sm font-black text-[var(--theme-primary)]"
                >
                  Open Tournament →
                </Link>
              </FcPanel>
            ))}
          </section>
        )}
      </div>
    </AppShell>
  );
}
