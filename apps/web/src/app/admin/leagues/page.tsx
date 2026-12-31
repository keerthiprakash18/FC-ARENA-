'use client';

import Link from 'next/link';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { useMemo, useState } from 'react';

import { AdminNavigation } from '@/components/admin/admin-navigation';
import { FcFilterBar } from '@/components/fc/fc-filter-bar';
import {
  FcEmptyState,
  FcErrorState,
  FcLoadingScreen,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';
import { SecondaryFeaturePage } from '@/components/fc/secondary-feature-page';
import { authenticatedRequest } from '@/lib/auth-client';

interface Membership {
  adminRole:
    | 'OWNER'
    | 'ADMIN'
    | null;

  league: {
    id: string;
    name: string;
    code: string;
    members: number;
    pendingApplications: number;
  };
}

export default function AdminLeaguesPage() {
  const [
    leagues,
    setLeagues,
  ] =
    useState<Membership[]>(
      [],
    );

  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  const visibleLeagues = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leagues.filter((membership) => {
      if (pendingOnly && membership.league.pendingApplications <= 0) return false;
      if (!q) return true;
      return [membership.league.name, membership.league.code, membership.adminRole].some((v) => v?.toLowerCase().includes(q));
    });
  }, [leagues, search, pendingOnly]);
  const initialLoad = useRecoverableLoad(async signal => {
    setLoading(true);
    try {
      const response = await authenticatedRequest<{ data: { leagues: Membership[] } }>('/leagues/my', { signal });
      if (!signal.aborted) setLeagues(response.data.leagues.filter(item => Boolean(item.adminRole)));
    } finally { if (!signal.aborted) setLoading(false); }
  });

  return (
    <SecondaryFeaturePage
      eyebrow="Admin"
      title="League Management"
      subtitle="Open a specific League for member, application and competition administration."
    >
      <AdminNavigation />

      {initialLoad.error ? <FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} /> : loading ? <FcLoadingScreen label="Loading admin leagues..." embedded /> : leagues.length === 0 ? (
        <FcEmptyState
          title="No League admin access"
          description="Admin tools appear only for Leagues where you are OWNER or ADMIN."
          actionLabel="Open Leagues"
          actionHref="/leagues"
        />
      ) : (
        <div className="space-y-4">
          <FcFilterBar
            search={{
              value: search,
              onChange: setSearch,
              placeholder: 'Search league name or code...',
              ariaLabel: 'Search admin leagues',
            }}
            actions={
              <button
                type="button"
                aria-pressed={pendingOnly}
                onClick={() => setPendingOnly((prev) => !prev)}
                className={`min-h-10 rounded-xl border px-3 text-xs font-semibold ${pendingOnly ? 'theme-primary-button' : 'theme-secondary-button'}`}
              >
                Has pending requests
              </button>
            }
            hasActiveFilters={Boolean(search.trim()) || pendingOnly}
            onReset={() => { setSearch(''); setPendingOnly(false); }}
            resultSummary={`${visibleLeagues.length} of ${leagues.length} leagues`}
          />
          {visibleLeagues.length === 0 ? (
            <FcEmptyState title="No matching leagues" description="Try another league name or clear filters." />
          ) : (
            <section className="grid gap-3 lg:grid-cols-2">
              {visibleLeagues.map(
            (
              membership,
            ) => (
              <FcPanel
                key={
                  membership.league.id
                }
                className="p-5"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-mono text-[10px] text-sky-400">
                      {
                        membership.league.code
                      }
                    </p>

                    <h2 className="mt-2 text-lg font-black">
                      {
                        membership.league.name
                      }
                    </h2>

                    <p className="mt-2 text-xs theme-muted">
                      {
                        membership.league.members
                      }{' '}
                      members ·{' '}
                      {
                        membership.league.pendingApplications
                      }{' '}
                      pending
                    </p>
                  </div>

                  <FcStatusBadge
                    label={
                      membership.adminRole ||
                      'ADMIN'
                    }
                    tone="amber"
                  />
                </div>

                <div className="mt-5 flex flex-wrap gap-2">
                  <Link
                    href={
                      `/leagues/${membership.league.id}/settings`
                    }
                    className="theme-primary-button inline-flex min-h-11 items-center rounded-xl px-4 py-3 text-sm font-black"
                  >
                    Settings
                  </Link>

                  <Link
                    href={
                      `/leagues/${membership.league.id}/members`
                    }
                    className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-4 py-3 text-sm font-black"
                  >
                    Members
                  </Link>
                </div>
              </FcPanel>
            ),
          )}
            </section>
          )}
        </div>
      )}
    </SecondaryFeaturePage>
  );
}
