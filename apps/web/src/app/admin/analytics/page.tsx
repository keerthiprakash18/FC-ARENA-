'use client';
import Link from 'next/link';
import { FcIcon } from '@/components/fc/fc-icons';
import { PremiumHero, PremiumSection } from '@/components/fc/premium-ui';

import {
  useEffect,
  useMemo,
  useState,
} from 'react';

import {
  AdminNavigation,
} from '@/components/admin/admin-navigation';

import {
  FcErrorState,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';

import {
  SecondaryFeaturePage,
} from '@/components/fc/secondary-feature-page';

import {
  authenticatedRequest,
} from '@/lib/auth-client';

interface OverviewData {
  scope: {
    global: boolean;
    leagueIds: string[];
  };

  totals: {
    players: number;
    leagues: number;
    tournaments: number;
    activeTournaments: number;
    completedTournaments: number;
    scheduledMatches: number;
    liveMatches: number;
    completedMatches: number;
    pendingResults: number;
    openDisputes: number;
    pendingApplications: number;
    activeWars: number;
    pushDevices: number;
  };

  trend: {
    label: string;

    days: Array<{
      day: string;
      newPlayers: number;
      confirmedResults: number;
    }>;
  };

  alerts: {
    staleScheduledMatches: number;
    oldPendingResults: number;
    oldOpenDisputes: number;
    total: number;
  };

  topLeagues: Array<{
    id: string;
    name: string;
    logoUrl: string | null;
    region: string | null;
    members: number;
    tournaments: number;
  }>;

  recentAudit: Array<{
    id: string;
    action: string;
    targetType: string;
    targetId: string;
    scopeType: string | null;
    scopeId: string | null;
    createdAt: string;

    actor: {
      id: string;
      name: string;
      playerCode: string | null;
    } | null;
  }>;
}

interface PlayerActivityData {
  daily: number;
  weekly: number;
  signups: number;
  day1Eligible: number;
  day1Returned: number;
  day7Eligible: number;
  day7Returned: number;
  inviteApplications: number;
  inviteApprovals: number;
}

interface GrowthSummaryData {
  windowDays: number;
  totalEvents: number;
  totalReferrals: number;
  attributedSignups: number;
  byEvent: Record<string, number>;
  bySource: Record<string, number>;
  topReferrers: Array<{ referralCode: string; count: number }>;
}

function GrowthAttributionPanel() {
  const [growth, setGrowth] = useState<GrowthSummaryData | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void authenticatedRequest<{ data: GrowthSummaryData }>('/admin/ops/growth-summary', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setGrowth(data); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!growth) return null;
  const topSources = Object.entries(growth.bySource).sort((a, b) => b[1] - a[1]).slice(0, 6);
  return (
    <section aria-labelledby="growth-attribution-heading" className="mt-5">
      <h2 id="growth-attribution-heading" className="theme-text text-lg font-bold">
        Growth &amp; referral attribution ({growth.windowDays} days)
      </h2>
      <dl className="mt-3 grid gap-3 sm:grid-cols-3">
        {[
          ['Tracked share/promo events', growth.totalEvents],
          ['Referrals linked', growth.totalReferrals],
          ['Attributed signups', growth.attributedSignups],
        ].map(([label, value]) => (
          <FcPanel key={String(label)} className="p-4">
            <dt className="theme-secondary-text text-sm">{label}</dt>
            <dd className="theme-text mt-2 text-xl font-bold">{value}</dd>
          </FcPanel>
        ))}
      </dl>
      {topSources.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {topSources.map(([source, count]) => (
            <span key={source} className="theme-panel rounded-full border px-3 py-1 text-xs font-semibold">
              {source}: {count}
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function PlayerActivity() {
  const [activity, setActivity] = useState<PlayerActivityData | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void authenticatedRequest<{ data: PlayerActivityData }>('/admin/ops/player-activity', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setActivity(data); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [attempt]);
  const rate = (numerator: number, denominator: number) =>
    denominator ? `${Math.round(numerator / denominator * 100)}% (${numerator}/${denominator})` : '—';
  return (
    <section aria-labelledby="player-activity-heading" className="mt-5">
      <h2 id="player-activity-heading" className="theme-text text-lg font-bold">Player activity and invite conversion</h2>
      <p className="theme-secondary-text mt-1 text-sm">
        Activity counts unique accounts with a login or refresh session, using IST calendar days.
        Retention uses the last 28 signup days and includes only cohorts with a complete return day.
      </p>
      {error ? <div className="theme-panel mt-3 rounded-xl border p-4"><p role="alert" className="theme-secondary-text text-sm">Player activity is temporarily unavailable. No missing values are treated as zero.</p><button type="button" className="theme-secondary-button mt-3 min-h-11 rounded-xl border px-4 text-sm font-semibold" onClick={() => { setError(false); setAttempt(value => value + 1); }}>Retry player activity</button></div> : activity ? (
        <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            ['Active today', activity.daily],
            ['Active in the last 7 days', activity.weekly],
            ['Signups in the last 28 complete days', activity.signups],
            ['Day 1 retention', rate(activity.day1Returned, activity.day1Eligible)],
            ['Day 7 retention', rate(activity.day7Returned, activity.day7Eligible)],
            ['Invite applications approved', rate(activity.inviteApprovals, activity.inviteApplications)],
          ].map(([label, value]) => (
            <FcPanel key={label} className="p-4">
              <dt className="theme-secondary-text text-sm">{label}</dt>
              <dd className="theme-text mt-2 text-xl font-bold">{value}</dd>
            </FcPanel>
          ))}
        </dl>
      ) : <p role="status">Loading player activity…</p>}
      <p className="theme-secondary-text mt-2 text-sm">
        Invite conversion counts approved membership applications from links created in the last 28 complete days and today.
      </p>
    </section>
  );
}

function humanize(
  value:
    string,
) {
  return value
    .replaceAll(
      '_',
      ' ',
    )
    .replace(
      /\b\w/g,
      (
        letter,
      ) =>
        letter.toUpperCase(),
    );
}

export default function AdminAnalyticsPage() {
  const [
    data,
    setData,
  ] =
    useState<OverviewData | null>(
      null,
    );

  const [
    error,
    setError,
  ] =
    useState('');

  const [overviewAttempt, setOverviewAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void authenticatedRequest<{ success: true; data: OverviewData; error: null }>(
      '/admin/ops/overview', { signal: controller.signal },
    ).then(response => {
      if (!controller.signal.aborted) setData(response.data);
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Unable to load admin analytics.');
    });
    return () => controller.abort();
  }, [overviewAttempt]);

  const maxTrend =
    useMemo(
      () =>
        Math.max(
          1,
          ...(
            data
              ?.trend.days ??
            []
          ).map(
            (
              day,
            ) =>
              Math.max(
                day.newPlayers,
                day.confirmedResults,
              ),
          ),
        ),
      [
        data,
      ],
    );

  return (
    <SecondaryFeaturePage
      eyebrow="Admin"
      title="Analytics"
      subtitle="Competition health, operational workload and verified activity for your admin scope."
      backHref="/more"
      backLabel="More"
      className="premium-operations"
      header={<PremiumHero variant="editorial" eyebrow="FC Arena · Competition operations" title="Analytics" description="A clear view of your competitions. Put the next decision first." action={data ? <a href="#pending-review" className="theme-primary-button premium-button">Open review queues <FcIcon name="chevronRight" size={16} /></a> : undefined}>
        {data ? <div className="premium-hero-tags"><span>{data.scope.global ? 'Global Scope' : `${data.scope.leagueIds.length} Managed League${data.scope.leagueIds.length === 1 ? '' : 's'}`}</span><span>{data.alerts.total} operational alerts</span><span>{data.totals.liveMatches} live matches</span></div> : null}
      </PremiumHero>}
      action={
        data ? (
          <FcStatusBadge
            label={
              data.scope
                .global
                ? 'Global Scope'
                : data.scope
                    .leagueIds
                    .length +
                  ' Managed League' +
                  (
                    data.scope
                      .leagueIds
                      .length ===
                    1
                      ? ''
                      : 's'
                  )
            }
            tone={
              data.scope
                .global
                ? 'amber'
                : 'cyan'
            }
          />
        ) : null
      }
    >
      <AdminNavigation />

      {error ? (
        <FcErrorState
          title="Analytics unavailable"
          message={error}
          retryLabel="Retry analytics"
          onRetry={() => { setError(''); setOverviewAttempt(value => value + 1); }}
        />
      ) : null}

      {data ? (
        <>
          <section id="pending-review" className="premium-review-workspace" aria-label="Admin workspace">
            <div className="premium-section-heading"><div><p className="premium-eyebrow">Your next decisions</p><h2>Pending review</h2></div><FcStatusBadge label={data.alerts.total === 0 ? 'Alerts clear' : `${data.alerts.total} operational alerts`} tone={data.alerts.total === 0 ? 'emerald' : 'amber'} /></div>
            <div className="premium-queue">
              <Link href="/admin/results"><span className="premium-queue-count">{data.totals.pendingResults}</span><span><strong>Results to verify</strong><small>Review submitted scores and supporting evidence</small></span><FcIcon name="chevronRight" size={20} /></Link>
              <Link href="/admin/disputes"><span className="premium-queue-count">{data.totals.openDisputes}</span><span><strong>Open disputes</strong><small>Review evidence and make the next decision</small></span><FcIcon name="chevronRight" size={20} /></Link>
              <Link href="/admin/leagues"><span className="premium-queue-count">{data.totals.pendingApplications}</span><span><strong>League applications</strong><small>Open your managed leagues and review membership</small></span><FcIcon name="chevronRight" size={20} /></Link>
            </div>
            <p className="theme-muted mt-4 text-sm">Recently completed: {data.totals.completedMatches} matches · {data.totals.completedTournaments} tournaments</p>
          </section>
          <section className="premium-metrics" aria-label="Competition activity summary">
            {[
              [
                'Players',
                data.totals
                  .players,
              ],
              [
                'Active Tournaments',
                data.totals
                  .activeTournaments,
              ],
              [
                'Completed Matches',
                data.totals
                  .completedMatches,
              ],
              [
                'Action Queue',
                data.totals
                  .pendingResults +
                data.totals
                  .openDisputes +
                data.totals
                  .pendingApplications,
              ],
            ].map(
              (
                item,
              ) => (
                <FcPanel
                  key={
                    item[0]
                  }
                  className="p-4 sm:p-5"
                >
                  <p className="text-2xl font-black">
                    {
                      item[1]
                    }
                  </p>

                  <p className="mt-1 text-[10px] font-black uppercase tracking-[0.12em] text-[var(--theme-text-secondary)]">
                    {
                      item[0]
                    }
                  </p>
                </FcPanel>
              ),
            )}
          </section>

          <section className="grid gap-4 xl:grid-cols-[1.4fr_0.8fr]">
            <FcPanel className="p-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                    Last 14 Days
                  </p>

                  <h2 className="mt-1 text-xl font-black">
                    Verified Activity
                  </h2>
                </div>

                <div className="flex gap-3 text-[10px] font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                  <span>
                    ● {
                      data
                        .trend
                        .label
                    }
                  </span>

                  <span className="text-[var(--theme-success)]">
                    ● Confirmed Results
                  </span>
                </div>
              </div>

              {data.trend.days.length > 0 ? (
                <>
                  <p className="theme-secondary-text mt-3 text-xs">Left bar: {data.trend.label}. Right bar: confirmed results. Both use the same scale.</p>
                  <div aria-hidden="true" className="premium-activity-chart mt-4 grid h-52 gap-1.5"
                    style={{ gridTemplateColumns: `repeat(${data.trend.days.length}, minmax(0, 1fr))` }}>
                    {data.trend.days.map(day => (
                      <div key={day.day} className="flex min-h-0 min-w-0 flex-col gap-1" title={`${day.day}: ${day.newPlayers} ${data.trend.label}, ${day.confirmedResults} confirmed results`}>
                        <div className="flex min-h-0 flex-1 items-end justify-center gap-px">
                          <span data-series="players" className="w-1/2 max-w-5 rounded-t-sm bg-[var(--theme-primary)]"
                            style={{ height: `${day.newPlayers / maxTrend * 100}%` }} />
                          <span data-series="results" className="w-1/2 max-w-5 rounded-t-sm bg-[var(--theme-success)]"
                            style={{ height: `${day.confirmedResults / maxTrend * 100}%` }} />
                        </div>
                        <span className="theme-secondary-text truncate text-center text-[10px] tabular-nums">{day.day.slice(8)}</span>
                      </div>
                    ))}
                  </div>
                  <details className="mt-5 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)]">
                    <summary className="theme-text flex min-h-11 cursor-pointer items-center px-3 text-sm font-semibold">View activity data</summary>
                    <div className="overflow-x-auto px-3 pb-3">
                      <table className="w-full table-fixed text-left text-xs tabular-nums">
                        <caption className="sr-only">Verified activity by day</caption>
                        <thead><tr className="theme-secondary-text bg-[var(--theme-secondary-background)]">
                          <th scope="col" className="rounded-l-lg px-2 py-2.5 font-semibold">Date</th>
                          <th scope="col" className="px-2 py-2.5 text-right font-semibold break-words">{data.trend.label}</th>
                          <th scope="col" className="rounded-r-lg px-2 py-2.5 text-right font-semibold break-words">Confirmed results</th>
                        </tr></thead>
                        <tbody>{data.trend.days.map(day => (
                          <tr key={day.day} className="theme-text transition-colors even:bg-[var(--theme-surface)]/50 hover:bg-sky-500/[0.06]">
                            <th scope="row" className="px-2 py-2.5 font-medium break-words"><time dateTime={day.day}>{day.day}</time></th>
                            <td className="px-2 py-2.5 text-right">{day.newPlayers}</td>
                            <td className="px-2 py-2.5 text-right">{day.confirmedResults}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </div>
                  </details>
                </>
              ) : <p className="theme-secondary-text mt-6 py-6 text-sm">No activity recorded for this period.</p>}

            </FcPanel>

            <FcPanel className="p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-warning)]">
                    Operational Alerts
                  </p>

                  <h2 className="mt-1 text-xl font-black">
                    Needs Attention
                  </h2>
                </div>

                <FcStatusBadge
                  label={
                    data.alerts
                      .total ===
                    0
                      ? 'Clear'
                      : data.alerts
                          .total +
                        ' Alert' +
                        (
                          data.alerts
                            .total ===
                          1
                            ? ''
                            : 's'
                        )
                  }
                  tone={
                    data.alerts
                      .total ===
                    0
                      ? 'emerald'
                      : 'amber'
                  }
                />
              </div>

              <div className="mt-5 space-y-2">
                {[
                  [
                    'Scheduled matches >2h late',
                    data.alerts
                      .staleScheduledMatches,
                  ],
                  [
                    'Pending results >30m',
                    data.alerts
                      .oldPendingResults,
                  ],
                  [
                    'Open disputes >24h',
                    data.alerts
                      .oldOpenDisputes,
                  ],
                ].map(
                  (
                    alert,
                  ) => (
                    <div
                      key={
                        alert[0]
                      }
                      className="flex items-center justify-between gap-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3"
                    >
                      <span className="text-sm text-[var(--theme-text-secondary)]">
                        {
                          alert[0]
                        }
                      </span>

                      <span className="text-lg font-black">
                        {
                          alert[1]
                        }
                      </span>
                    </div>
                  ),
                )}
              </div>
            </FcPanel>
          </section>

           {data.scope.global ? <PlayerActivity /> : null}
           {data.scope.global ? <GrowthAttributionPanel /> : null}
           <section aria-labelledby="ops-quality-title" className="mt-5">
             <h2 id="ops-quality-title" className="theme-text text-lg font-bold">Competition quality · operational ratios</h2>
             <p className="theme-secondary-text mt-1 text-xs leading-5">
               These are current operational ratios, not player retention or acquisition metrics.
               Cancelled matches and historical closed disputes are excluded.
             </p>
             <div className="mt-3 grid gap-3 sm:grid-cols-3">
               <FcPanel className="p-4">
                 <p className="theme-secondary-text text-xs">Completed match share</p>
                 <p className="theme-text mt-2 text-2xl font-bold">
                   {data.totals.completedMatches + data.totals.liveMatches + data.totals.scheduledMatches > 0
                     ? `${Math.round(100 * data.totals.completedMatches / (data.totals.completedMatches + data.totals.liveMatches + data.totals.scheduledMatches))}%`
                     : '—'}
                 </p>
                 <p className="theme-secondary-text mt-1 text-xs">Completed ÷ (completed + live + scheduled)</p>
               </FcPanel>
               <FcPanel className="p-4">
                 <p className="theme-secondary-text text-xs">Open disputes per 1,000 completed matches</p>
                 <p className="theme-text mt-2 text-2xl font-bold">
                   {data.totals.completedMatches > 0
                     ? (data.totals.openDisputes * 1_000 / data.totals.completedMatches).toFixed(1)
                     : '—'}
                 </p>
                 <p className="theme-secondary-text mt-1 text-xs">Current open disputes, not historical dispute incidence</p>
               </FcPanel>
               <FcPanel className="p-4">
                 <p className="theme-secondary-text text-xs">Active tournament share</p>
                 <p className="theme-text mt-2 text-2xl font-bold">
                   {data.totals.tournaments > 0
                     ? `${Math.round(100 * data.totals.activeTournaments / data.totals.tournaments)}%`
                     : '—'}
                 </p>
                 <p className="theme-secondary-text mt-1 text-xs">Active, open and closed-registration tournaments ÷ total</p>
               </FcPanel>
             </div>
           </section>

           <PremiumSection label="Operational detail" title="Competition health">
           <div className="premium-spread">
            <FcPanel className="p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                Competition Operations
              </p>

              <h2 className="mt-1 text-xl font-black">
                Current Load
              </h2>

               <div className="premium-operations-counts mt-5">
                {Object.entries(
                  {
                    tournaments:
                      data.totals
                        .tournaments,
                    completed_tournaments:
                      data.totals
                        .completedTournaments,
                    scheduled_matches:
                      data.totals
                        .scheduledMatches,
                    live_matches:
                      data.totals
                        .liveMatches,
                    pending_results:
                      data.totals
                        .pendingResults,
                    open_disputes:
                      data.totals
                        .openDisputes,
                    pending_applications:
                      data.totals
                        .pendingApplications,
                    active_league_wars:
                      data.totals
                        .activeWars,
                    push_devices:
                      data.totals
                        .pushDevices,
                  },
                ).map(
                  (
                    [
                      label,
                      value,
                    ],
                  ) => (
                    <div
                      key={
                        label
                      }
                       className="premium-operations-count"
                    >
                      <p className="text-lg font-black">
                        {
                          value
                        }
                      </p>

                      <p className="mt-1 text-[9px] font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                        {
                          humanize(
                            label,
                          )
                        }
                      </p>
                    </div>
                  ),
                )}
              </div>
            </FcPanel>

            <FcPanel className="p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-warning)]">
                Managed Ecosystem
              </p>

              <h2 className="mt-1 text-xl font-black">
                League Overview
              </h2>

              <div className="mt-5 space-y-2">
                {data.topLeagues.map(
                  (
                    league,
                  ) => (
                    <div
                      key={
                        league.id
                      }
                      className="flex items-center gap-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3"
                    >
                      <span className="theme-avatar grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-xl border text-xs font-black">
                        {league.logoUrl ? (
                          <img
                            src={
                              league.logoUrl
                            }
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          league.name
                            .slice(
                              0,
                              2,
                            )
                            .toUpperCase()
                        )}
                      </span>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-black">
                          {
                            league.name
                          }
                        </p>

                        <p className="mt-1 text-xs text-[var(--theme-text-secondary)]">
                          {
                            league.members
                          }{' '}
                          members ·{' '}
                          {
                            league.tournaments
                          }{' '}
                          tournaments
                        </p>
                      </div>
                    </div>
                  ),
                )}
              </div>
            </FcPanel>
           </div>
           </PremiumSection>

          <FcPanel className="overflow-hidden">
            <div className="border-b border-[var(--theme-border)] p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-text-secondary)]">
                Audit Trail
              </p>

              <h2 className="mt-1 text-xl font-black">
                Recent Admin Activity
              </h2>
            </div>

            <div className="divide-y divide-[var(--theme-border)]">
              {data.recentAudit.map(
                (
                  event,
                ) => (
                  <div
                    key={
                      event.id
                    }
                    className="grid gap-2 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black">
                        {
                          humanize(
                            event.action,
                          )
                        }
                      </p>

                      <p className="mt-1 truncate text-xs text-[var(--theme-text-secondary)]">
                        {
                          event.actor
                            ?.name ??
                          'System'
                        }{' '}
                        ·{' '}
                        {
                          event.targetType
                        }
                      </p>
                    </div>

                    <span className="text-xs text-[var(--theme-text-secondary)]">
                      {new Date(
                        event.createdAt,
                      ).toLocaleString()}
                    </span>
                  </div>
                ),
              )}

              {data.recentAudit
                .length ===
                0 ? (
                <p className="p-6 text-center text-sm text-[var(--theme-text-secondary)]">
                  No audit events in this admin scope yet.
                </p>
              ) : null}
            </div>
          </FcPanel>
        </>
      ) : !error ? (
        <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)]">
          <p role="status">Loading admin analytics...</p>
        </FcPanel>
      ) : null}
    </SecondaryFeaturePage>
  );
}
