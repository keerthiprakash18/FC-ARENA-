"use client";
import { useRouteLeague } from '@/lib/active-league';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';

import { LeagueInvite } from "@/components/fc/league-invite";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";

import { AppShell } from "@/components/app/app-shell";

import { PremiumHero } from "@/components/fc/premium-ui";
import { FcIcon, iconNameFromLegacy } from "@/components/fc/fc-icons";

import {
  FcLoadingScreen,
  FcErrorState,
  FcPanel,
  FcStatCard,
} from "@/components/fc/fc-ui";

import { LeagueNavigation } from "@/components/leagues/league-navigation";

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from "@/lib/auth-client";

interface LeagueHome {
  id: string;
  name: string;
  logoUrl?: string | null;
  code: string;
  description: string | null;
  region: string | null;
  rules: string | null;
  members: number;
  maxMembers: number;
  pendingApplications: number;
  membershipType: "PRIMARY" | "SECONDARY";
  adminRole: "OWNER" | "ADMIN" | null;
  canManageMembers?: boolean;

  creator: {
    id: string;
    fullName: string;
    playerCode: string | null;
    inGameName: string | null;
  };
}

interface TournamentSummary {
  id: string;
  status: string;
}

export default function LeagueOverviewPage() {
  const { leagueId } = useParams<{
    leagueId: string;
  }>();


  const [user, setUser] = useState<CurrentUser | null>(null);

  const [league, setLeague] = useState<LeagueHome | null>(null);

  const [tournaments, setTournaments] = useState<TournamentSummary[]>([]);

  useRouteLeague(user?.id, league?.id === leagueId ? league.id : null);

  const initialLoad = useRecoverableLoad(async signal => {
    const [current, leagueResponse, tournamentResponse] = await Promise.all([
      getCurrentUser({ signal }),
      authenticatedRequest<{ data: { league: LeagueHome } }>(`/leagues/${leagueId}`, { signal }),
      authenticatedRequest<{ data: { tournaments: TournamentSummary[] } }>(`/leagues/${leagueId}/tournaments`, { signal }),
    ]);
    if (signal.aborted) return;
    setUser(current); setLeague(leagueResponse.data.league); setTournaments(tournamentResponse.data.tournaments);
  }, leagueId);
  if (initialLoad.error) return <AppShell currentUser={user ?? undefined}><FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} /></AppShell>;
  if (!user || !league || league.id !== leagueId) {
    return <FcLoadingScreen label="Loading League Overview..." />;
  }

  const activeTournaments = tournaments.filter(
    (tournament) => !["COMPLETED", "CANCELLED"].includes(tournament.status),
  ).length;

  return (
    <AppShell playerName={user.player?.identity?.inGameName}>
      <div className="premium-page premium-league-hub">
        <Link href="/leagues" className="premium-quiet">← My Leagues</Link>
        <PremiumHero
          eyebrow={`League hub · ${league.region || "Global"}`}
          title={league.name}
          description={league.description || "Your club. Your players. Your competition."}
          crest={league.name}
          imageUrl={league.logoUrl}
          action={<Link href={`/leagues/${leagueId}/tournaments`} className="theme-primary-button premium-button">Open Tournaments <FcIcon name="chevronRight" size={16} /></Link>}
        ><div className="premium-hero-tags"><span>{league.members} / {league.maxMembers} members</span><span>{league.membershipType}</span><span>{league.adminRole || "Player"}</span><span>{activeTournaments} active tournaments</span><span>{league.code}</span></div></PremiumHero>

        <LeagueNavigation leagueId={leagueId} canManageMembers={league.canManageMembers ?? Boolean(league.adminRole)} />
        {(league.canManageMembers ?? Boolean(league.adminRole)) ? <Link href={`/leagues/${leagueId}/settings#join-requests`} className="theme-primary-button inline-flex min-h-11 items-center rounded-xl px-4 py-3 text-sm font-bold">
          {league.pendingApplications ? `Review ${league.pendingApplications} join requests` : 'Manage join requests'}
        </Link> : null}
        <div className="flex flex-wrap gap-2">
          <Link href={`/leagues/${leagueId}/chat`} className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-bold">League Group Chat</Link>
          <Link href={`/arena-talk?leagueId=${leagueId}`} className="community-button">Arena Talk ↗</Link>
        </div>

        <section className="premium-metrics" aria-label="League summary">
          <FcStatCard
            label="Members"
            value={league.members}
            detail={`Max ${league.maxMembers}`}
          />

          <FcStatCard
            label="Active Tournaments"
            value={activeTournaments}
            detail={`${tournaments.length} total`}
            tone="emerald"
          />

          <FcStatCard
            label="Pending Requests"
            value={league.pendingApplications}
            detail={league.adminRole ? "Admin review" : "League applications"}
            tone="amber"
          />

          <FcStatCard
            label="Your Role"
            value={league.adminRole || "PLAYER"}
            detail={league.membershipType}
            tone="slate"
          />
        </section>

        <section className="premium-hub-links" aria-label="League destinations">
          {[
            [
              "Tournaments",
              "Create and manage competitions",
              `/leagues/${leagueId}/tournaments`,
              "◇",
            ],
            [
              "Leaderboards",
              "League-wide player performance across verified Tournaments",
              `/leaderboards?league=${leagueId}`,
              "★",
            ],
            [
              "Analytics",
              "Season completion and verified-result metrics",
              `/leagues/${leagueId}/analytics`,
              "▦",
            ],
            [
              "Standings",
              "Tournament-by-Tournament standings tables",
              `/leagues/${leagueId}/standings`,
              "≣",
            ],
            [
              "Fixtures",
              "All matches from this League",
              `/leagues/${leagueId}/fixtures`,
              "⚽",
            ],
            [
              "Group Chat",
              "Private live chat for league members and admins",
              `/leagues/${leagueId}/chat`,
              "◉",
            ],
            [
              "Members",
              "Players and member management",
              `/leagues/${leagueId}/members`,
              "◎",
            ],
            [
              "Teams",
              "Tournament teams in this League",
              `/leagues/${leagueId}/teams`,
              "◈",
            ],
            [
              "Settings",
              league.adminRole
                ? "Applications and League controls"
                : "Membership and League information",
              `/leagues/${leagueId}/settings`,
              "⚙",
            ],
          ].map(([title, description, href, icon]) => (
            <Link
              key={title}
              href={href}
              className={title === "Tournaments" ? "premium-destination is-featured" : "premium-destination"}
            >
              <FcIcon name={iconNameFromLegacy(icon)} size={24} />
              <span><strong>{title}</strong><span>{description}</span></span>
              <FcIcon name="chevronRight" size={18} />
            </Link>
          ))}
        </section>
        <LeagueInvite leagueId={leagueId} code={league.code} name={league.name}
          canInvite={league.canManageMembers ?? league.adminRole === "OWNER"} />

        <FcPanel className="p-5">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] theme-muted">
            League Owner
          </p>

          <p className="mt-2 font-black">{league.creator.fullName}</p>

          <p className="mt-1 text-sm text-sky-300">
            {league.creator.inGameName || "No in-game name"}
          </p>
        </FcPanel>
      </div>
    </AppShell>
  );
}
