"use client";
import { FcPageHeader, FcSkeleton } from '@/components/fc/fc-ui';
import Link from "next/link";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/app/app-shell";
import { PlayerJourney } from "@/components/experience/player-journey";
import { DailyRewards } from '@/components/experience/daily-rewards';
import { WeeklyBountiesPanel } from '@/components/experience/weekly-bounties-panel';
import {
  authenticatedRequest,
  getCurrentUser,
  type CurrentUser,
} from "@/lib/auth-client";
import { errorMessage, type ApiData } from "@/lib/player-experience";
interface Career {
  lifetimeStatistics: {
    matches: number;
    wins: number;
    goalsFor: number;
    winRate: number;
  };
  matchHistory: Array<{ id: string; confirmedAt: string; outcome: 'W' | 'D' | 'L' }>;
}
export default function ExperiencePage() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [career, setCareer] = useState<Career | null>(null);
  const [error, setError] = useState("");
  async function load() {
    setError("");
    try {
      const [u, c] = await Promise.all([
        getCurrentUser(),
        authenticatedRequest<ApiData<Career>>("/players/me/career"),
      ]);
      setUser(u);
      setCareer(c.data);
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    // The calendar mounts after the account loads, so retry the header's anchor
    // after that render instead of leaving the player at the top of the page.
    if (user && career && window.location.hash === '#daily-check-in') {
      document.getElementById('daily-check-in')?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }, [user, career]);
  return (
    <AppShell currentUser={user || undefined}>
      <div className="community-page">
        <FcPageHeader
          title="Player Journey"
          icon="activity"
          subtitle="Play verified matches, complete missions and build your player identity."
          action={<Link href="/profile" className="theme-secondary-button inline-flex min-h-11 items-center border px-4 text-sm">Profile settings</Link>}
        />
        {error ? (
          <div className="community-error" role="alert">
            {error}
            <button type="button" onClick={() => void load()}>Try again</button>
            <Link href="/login">Sign in</Link>
          </div>
        ) : user && career ? (
          <>
            <nav className="sticky top-[68px] z-10 flex gap-2 overflow-x-auto rounded-full border border-[var(--theme-border)] bg-[var(--theme-surface)] p-1.5 shadow-sm [scrollbar-width:none]" aria-label="Player journey sections">
              <a href="#daily-check-in" className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-full px-3.5 text-xs font-bold text-[var(--theme-text-secondary)] transition hover:bg-[var(--theme-primary-soft)] hover:text-[var(--theme-primary)]">Daily check-in</a>
              <a href="#bounties" className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-full px-3.5 text-xs font-bold text-[var(--theme-text-secondary)] transition hover:bg-[var(--theme-primary-soft)] hover:text-[var(--theme-primary)]">Bounties</a>
              <a href="#predictions" className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-full px-3.5 text-xs font-bold text-[var(--theme-text-secondary)] transition hover:bg-[var(--theme-primary-soft)] hover:text-[var(--theme-primary)]">Pick&apos;em</a>
              <a href="#player-progress" className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-full px-3.5 text-xs font-bold text-[var(--theme-text-secondary)] transition hover:bg-[var(--theme-primary-soft)] hover:text-[var(--theme-primary)]">Missions &amp; progress</a>
            </nav>
            <DailyRewards userId={user.id} full />
            <WeeklyBountiesPanel />
            <div id="player-progress" className="scroll-mt-24">
            <PlayerJourney
            full
            weeklyHistory={career.matchHistory ?? []}
            player={{
              name: user.player?.identity?.inGameName || user.fullName,
              code: user.player?.playerCode || null,
              avatar: user.player?.profileImageUrl || null,
              verified: user.player?.identity?.isVerified || false,
              matches: career.lifetimeStatistics.matches,
              wins: career.lifetimeStatistics.wins,
              goals: career.lifetimeStatistics.goalsFor,
              winRate: career.lifetimeStatistics.winRate,
            }}
          />
            </div>
          </>
        ) : (
          <div role="status" aria-live="polite" className="space-y-4">
            <span className="sr-only">Loading your player journey…</span>
            <div className="flex gap-2 rounded-full border border-[var(--theme-border)] bg-[var(--theme-surface)] p-1.5" aria-hidden="true">
              {[0, 1, 2, 3].map((idx) => <FcSkeleton key={idx} className="h-9 w-24 rounded-full" />)}
            </div>
            <div className="theme-panel rounded-2xl border p-5" aria-hidden="true">
              <FcSkeleton className="h-5 w-44" />
              <FcSkeleton className="mt-4 h-24 w-full" />
            </div>
            <div className="grid gap-3 sm:grid-cols-3" aria-hidden="true">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="theme-panel rounded-2xl border p-4">
                  <FcSkeleton className="h-4 w-28" />
                  <FcSkeleton className="mt-3 h-12 w-full" />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
