import Link from 'next/link';

import {
  PublicInfoCard,
  PublicInfoPage,
} from '@/components/fc/public-info-page';
import { SupportTicketPanel } from './support-ticket-panel';
import { AdminTournamentGuide } from '@/components/tournaments/admin-tournament-guide';

export default function HelpPage() {
  return (
    <PublicInfoPage
      eyebrow="Support"
      title="Help & Support"
      description="Use the section that matches your issue. FC ARENA keeps League, Tournament and Match actions inside their real competition context."
    >
      <PublicInfoCard
        title="Getting started"
        icon="profile"
      >
        <p>
          Sign in to access your player profile, League memberships, Tournaments, Fixtures, results and career history.
        </p>

        <Link
          href="/login"
          className="theme-text-link inline-flex min-h-10 items-center font-semibold"
        >
          Sign in to FC ARENA
        </Link>
      </PublicInfoCard>

      <PublicInfoCard
        title="League & Tournament help"
        icon="tournament"
      >
        <p>
          League joins use the existing League workflow. Tournament registration, groups, teams, standings and fixtures remain inside the selected League or Tournament.
        </p>
      </PublicInfoCard>

      <PublicInfoCard
        title="Match result help"
        icon="result"
      >
        <p>
          Result submission, OCR verification, confirmed results and disputes are handled from the relevant Match Center so the correct fixture and permissions are preserved.
        </p>
      </PublicInfoCard>

      <AdminTournamentGuide defaultOpen showCta />

       <SupportTicketPanel />
    </PublicInfoPage>
  );
}
