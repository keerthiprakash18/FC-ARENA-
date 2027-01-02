import type { PrismaService } from '../database/prisma.service.js';

/**
 * Returns true when a PUBLIC tournament belongs to FC ARENA GLOBAL or backs an
 * open/live Event Cup campaign so signed-in non-members may view read-only
 * tournament details before auto-joining on registration.
 */
export async function isPublicGlobalOrEventCupTournament(
  prisma: Pick<PrismaService, 'league' | 'eventCampaign'>,
  tournament: {
    id: string;
    leagueId: string;
    visibility?: string | null;
    league?: { name?: string | null } | null;
  },
): Promise<boolean> {
  if (tournament.visibility !== 'PUBLIC') return false;

  let leagueName = tournament.league?.name;
  if (typeof leagueName !== 'string' && typeof prisma.league?.findUnique === 'function') {
    const league = await prisma.league.findUnique({
      where: { id: tournament.leagueId },
      select: { name: true },
    });
    leagueName = league?.name;
  }
  if (typeof leagueName === 'string' && leagueName.trim().toUpperCase() === 'FC ARENA GLOBAL') {
    return true;
  }

  if (typeof prisma.eventCampaign?.findFirst === 'function') {
    const campaign = await prisma.eventCampaign.findFirst({
      where: { tournamentId: tournament.id, status: { in: ['OPEN', 'LIVE'] } },
      select: { id: true },
    });
    if (campaign) return true;
  }

  return false;
}
