'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  AdminNavigation,
} from '@/components/admin/admin-navigation';

import {
  FcErrorState,
  FcLoadingScreen,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';

import {
  SecondaryFeaturePage,
} from '@/components/fc/secondary-feature-page';

import {
  authenticatedRequest,
} from '@/lib/auth-client';

interface BackupView {
  id: string;
  status: 'SUCCESS' | 'FAILED';
  startedAt: string;
  completedAt: string;
  sizeBytes: string | null;
  checksumSha256: string | null;
  storageKind: string;
  retentionDays: number;
  sourceHost: string | null;
  errorMessage: string | null;
}

interface DurableTelemetryView {
  enabled: boolean;
  source: string;
  droppedSamples?: number;
  percentileType?: string;
  days: Array<{
    day: string;
    metrics: Record<string, {
      samples?: number;
      p75UpperBound?: number | null;
      p95UpperBound?: number | null;
      events?: number;
      unit?: string;
    }>;
  }>;
}

interface SystemData {
  status: 'HEALTHY' | 'DEGRADED';
  checkedAt: string;

  runtime: {
    environment: string;
    node: string;
    uptimeSeconds: number;

    memory: {
      rssMb: number;
      heapUsedMb: number;
      heapTotalMb: number;
    };
  };

  database: {
    connected: boolean;
    latencyMs: number;
  };

  auth: {
    activeSessions: number;
  };

  push: {
    configured: boolean;
    devices: number;
    pendingDeliveries: number;
    failedDeliveries: number;
  };

  moderation: {
    openDisputes: number;
    pendingResults: number;
  };

  backup: {
    reportingConfigured: boolean;
    healthy: boolean;
    ageHours: number | null;
    latest: BackupView | null;
    latestSuccess: BackupView | null;
    latestFailure: BackupView | null;
  };
}

function formatUptime(
  seconds:
    number,
) {
  const days =
    Math.floor(
      seconds /
      86400,
    );

  const hours =
    Math.floor(
      (
        seconds %
        86400
      ) /
      3600,
    );

  const minutes =
    Math.floor(
      (
        seconds %
        3600
      ) /
      60,
    );

  if (
    days >
    0
  ) {
    return (
      days +
      'd ' +
      hours +
      'h'
    );
  }

  return (
    hours +
    'h ' +
    minutes +
    'm'
  );
}

function formatBytes(
  raw:
    string | null,
) {
  if (
    !raw
  ) {
    return '—';
  }

  const bytes =
    Number(
      raw,
    );

  if (
    !Number.isFinite(
      bytes,
    )
  ) {
    return raw;
  }

  if (
    bytes >=
    1024 *
      1024 *
      1024
  ) {
    return (
      (
        bytes /
        1024 /
        1024 /
        1024
      ).toFixed(
        2,
      ) +
      ' GB'
    );
  }

  if (
    bytes >=
    1024 *
      1024
  ) {
    return (
      (
        bytes /
        1024 /
        1024
      ).toFixed(
        1,
      ) +
      ' MB'
    );
  }

  return (
    Math.round(
      bytes /
      1024,
    ) +
    ' KB'
  );
}

export default function AdminSystemPage() {
  const [
    data,
    setData,
  ] =
    useState<SystemData | null>(
      null,
    );

  const [
    error,
    setError,
  ] =
    useState('');
  const [telemetry, setTelemetry] = useState<DurableTelemetryView | null>(null);
  const activeRef = useRef(true);
  const inFlightRef = useRef(false);

  const load = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const response =
        await authenticatedRequest<{
          success: true;
          data: SystemData;
          error: null;
        }>('/admin/ops/system');

      if (!activeRef.current) return;
      setData(
        response.data,
      );
      // Optional aggregate metrics must not prevent normal system/backup status.
      void authenticatedRequest<{ data: DurableTelemetryView }>('/admin/ops/telemetry')
        .then(result => {
          if (activeRef.current) setTelemetry(result.data);
        })
        .catch(() => {
          if (activeRef.current) {
            setTelemetry({
              enabled: false,
              source: 'temporarily_unavailable',
              days: [],
            });
          }
        });

      setError(
        '',
      );
    } catch (
      err
    ) {
      if (!activeRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load system status.',
      );
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    activeRef.current = true;
    void load();

    const timer =
      window.setInterval(
        () => {
          if (document.visibilityState !== 'hidden' && navigator.onLine !== false) {
            void load();
          }
        },
        30_000,
      );

    return () => {
      activeRef.current = false;
      window.clearInterval(
        timer,
      );
    };
  }, [load]);

  return (
    <SecondaryFeaturePage
      eyebrow="Super Admin"
      title="System Monitoring"
      className="fc-admin-system"
      subtitle="API runtime, database latency, push delivery, moderation queues and production backup health."
      backHref="/more"
      backLabel="More"
      action={
        data ? (
          <FcStatusBadge
            label={
              data.status
            }
            tone={
              data.status ===
              'HEALTHY'
                ? 'emerald'
                : 'amber'
            }
          />
        ) : null
      }
    >
      <AdminNavigation />

      {error ? (
        <FcErrorState title="System status unavailable" message={error} onRetry={() => void load()} />
      ) : null}

      {!data && !error ? <FcLoadingScreen label="Loading system health…" embedded /> : null}

      {data ? (
        <>
          <section className="fc-admin-health" aria-label="System health summary">
            {[
              [
                'Database',
                data.database
                  .connected
                  ? 'Connected'
                  : 'Offline',
                data.database
                  .connected
                  ? 'emerald'
                  : 'red',
              ],
              [
                'DB Latency',
                data.database
                  .latencyMs +
                  ' ms',
                data.database
                  .latencyMs <
                  250
                  ? 'emerald'
                  : 'amber',
              ],
              [
                'API Uptime',
                formatUptime(
                  data.runtime
                    .uptimeSeconds,
                ),
                'cyan',
              ],
              [
                'Backup',
                data.backup
                  .healthy
                  ? 'Healthy'
                  : 'Attention',
                data.backup
                  .healthy
                  ? 'emerald'
                  : 'amber',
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
                  <p className="text-[10px] font-black uppercase tracking-[0.12em] theme-muted">
                    {
                      item[0]
                    }
                  </p>

                  <div className="mt-2">
                    <FcStatusBadge
                      label={
                        String(
                          item[1],
                        )
                      }
                      tone={
                        item[2] as
                          | 'emerald'
                          | 'red'
                          | 'cyan'
                          | 'amber'
                      }
                    />
                  </div>
                </FcPanel>
              ),
            )}
          </section>

          {telemetry ? (
            <FcPanel className="mt-4 p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="theme-text text-xl font-semibold">Historical performance · last 7 days</h2>
                  <p className="theme-secondary-text mt-2 max-w-3xl text-sm leading-6">
                    Anonymous aggregate API timings, Web Vitals and HTTP 5xx only.
                    Percentiles are upper bounds of histogram buckets, not exact measurements.
                    No player identities, paths, addresses or query parameters are stored.
                  </p>
                </div>
                <FcStatusBadge
                  label={telemetry.enabled ? 'Redis history enabled' : 'Historical metrics not configured'}
                  tone={telemetry.enabled ? 'emerald' : 'amber'}
                />
              </div>
              {telemetry.enabled ? (
                  <div className="fc-scroll-region mt-4 overflow-x-auto rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)]" tabIndex={0} role="region" aria-label="Historical performance table">
                  <table className="w-full min-w-[560px] border-collapse text-left text-sm">
                    <caption className="sr-only">Daily API timings, client LCP, HTTP 5xx</caption>
                    <thead className="theme-secondary-text bg-[var(--theme-secondary-background)] text-xs">
                      <tr>
                        <th scope="col" className="p-3 font-semibold">UTC day</th>
                        <th scope="col" className="p-3 font-semibold">API samples</th>
                        <th scope="col" className="p-3 font-semibold">API p95 max</th>
                        <th scope="col" className="p-3 font-semibold">LCP p75 max</th>
                        <th scope="col" className="p-3 font-semibold">HTTP 5xx</th>
                      </tr>
                    </thead>
                    <tbody>
                      {telemetry.days.map(row => (
                        <tr key={row.day} className="border-t border-[var(--theme-border)]/70 transition-colors even:bg-[var(--theme-surface)]/50 hover:bg-sky-500/[0.06]">
                          <th scope="row" className="theme-text p-3 font-semibold">{row.day}</th>
                          <td className="p-3 tabular-nums">{row.metrics.API_MS?.samples ?? 0}</td>
                          <td className="p-3 tabular-nums">{row.metrics.API_MS?.p95UpperBound == null ? '—' : `${row.metrics.API_MS.p95UpperBound} ms`}</td>
                          <td className="p-3 tabular-nums">{row.metrics.LCP?.p75UpperBound == null ? '—' : `${row.metrics.LCP.p75UpperBound} ms`}</td>
                          <td className="p-3 tabular-nums">{row.metrics.API_5XX?.events ?? 0}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {telemetry.droppedSamples ? (
                    <p role="status" className="theme-secondary-text mt-3 text-xs">
                      {telemetry.droppedSamples} sample(s) dropped due to bounded memory queue.
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="theme-secondary-text mt-4 text-sm">
                  Enable TELEMETRY_DURABLE_ENABLED with the existing Redis configuration
                  after staging validation. Live API monitoring continues to work without historical storage.
                </p>
              )}
            </FcPanel>
          ) : null}

          <section className="grid gap-4 lg:grid-cols-2">
            <FcPanel className="p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
                Runtime
              </p>

              <h2 className="mt-1 text-xl font-black">
                API Process
              </h2>

              <div className="mt-5 grid grid-cols-2 gap-2">
                {[
                  [
                    'Environment',
                    data.runtime
                      .environment,
                  ],
                  [
                    'Node',
                    data.runtime
                      .node,
                  ],
                  [
                    'RSS Memory',
                    data.runtime
                      .memory
                      .rssMb +
                      ' MB',
                  ],
                  [
                    'Heap',
                    data.runtime
                      .memory
                      .heapUsedMb +
                      ' / ' +
                      data.runtime
                        .memory
                        .heapTotalMb +
                      ' MB',
                  ],
                  [
                    'Active Sessions',
                    data.auth
                      .activeSessions,
                  ],
                  [
                    'Checked',
                    new Date(
                      data.checkedAt,
                    ).toLocaleTimeString(),
                  ],
                ].map(
                  (
                    item,
                  ) => (
                    <div
                      key={
                        item[0]
                      }
                      className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3"
                    >
                      <p className="text-[9px] font-black uppercase tracking-wider theme-muted">
                        {
                          item[0]
                        }
                      </p>

                      <p className="mt-1 break-words text-sm font-black">
                        {
                          item[1]
                        }
                      </p>
                    </div>
                  ),
                )}
              </div>
            </FcPanel>

            <FcPanel className="p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-400">
                Push Delivery
              </p>

              <h2 className="mt-1 text-xl font-black">
                Notification Worker
              </h2>

              <div className="mt-4 flex items-center justify-between rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                <span className="text-sm text-[var(--theme-text-secondary)]">
                  Firebase Admin
                </span>

                <FcStatusBadge
                  label={
                    data.push
                      .configured
                      ? 'Configured'
                      : 'Disabled'
                  }
                  tone={
                    data.push
                      .configured
                      ? 'emerald'
                      : 'amber'
                  }
                />
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                {[
                  [
                    'Devices',
                    data.push
                      .devices,
                  ],
                  [
                    'Pending',
                    data.push
                      .pendingDeliveries,
                  ],
                  [
                    'Failed',
                    data.push
                      .failedDeliveries,
                  ],
                ].map(
                  (
                    item,
                  ) => (
                    <div
                      key={
                        item[0]
                      }
                      className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3"
                    >
                      <p className="text-xl font-black">
                        {
                          item[1]
                        }
                      </p>

                      <p className="mt-1 text-[9px] font-black uppercase tracking-wider theme-muted">
                        {
                          item[0]
                        }
                      </p>
                    </div>
                  ),
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                  <p className="text-xl font-black">
                    {
                      data
                        .moderation
                        .pendingResults
                    }
                  </p>

                  <p className="mt-1 text-[9px] font-black uppercase tracking-wider theme-muted">
                    Pending Results
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                  <p className="text-xl font-black">
                    {
                      data
                        .moderation
                        .openDisputes
                    }
                  </p>

                  <p className="mt-1 text-[9px] font-black uppercase tracking-wider theme-muted">
                    Open Disputes
                  </p>
                </div>
              </div>
            </FcPanel>
          </section>

          <FcPanel className="p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                  Disaster Recovery
                </p>

                <h2 className="mt-1 text-xl font-black">
                  PostgreSQL Backup Health
                </h2>

                <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                  Daily backup runner validates the pg_dump archive before reporting metadata. Database contents never pass through this monitoring endpoint.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <FcStatusBadge
                  label={
                    data.backup
                      .reportingConfigured
                      ? 'Reporter Configured'
                      : 'Reporter Not Configured'
                  }
                  tone={
                    data.backup
                      .reportingConfigured
                      ? 'cyan'
                      : 'amber'
                  }
                />

                <FcStatusBadge
                  label={
                    data.backup
                      .healthy
                      ? 'Fresh Backup'
                      : 'Backup Attention'
                  }
                  tone={
                    data.backup
                      .healthy
                      ? 'emerald'
                      : 'amber'
                  }
                />
              </div>
            </div>

            {data.backup
              .latestSuccess ? (
              <div className="mt-5 grid gap-3 md:grid-cols-4">
                <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                  <p className="text-[9px] font-black uppercase tracking-wider theme-muted">
                    Last Success
                  </p>

                  <p className="mt-2 text-sm font-black">
                    {new Date(
                      data.backup
                        .latestSuccess
                        .completedAt,
                    ).toLocaleString()}
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                  <p className="text-[9px] font-black uppercase tracking-wider theme-muted">
                    Backup Age
                  </p>

                  <p className="mt-2 text-sm font-black">
                    {
                      data.backup
                        .ageHours ===
                      null
                        ? '—'
                        : data.backup
                            .ageHours +
                          ' h'
                    }
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                  <p className="text-[9px] font-black uppercase tracking-wider theme-muted">
                    Size
                  </p>

                  <p className="mt-2 text-sm font-black">
                    {
                      formatBytes(
                        data.backup
                          .latestSuccess
                          .sizeBytes,
                      )
                    }
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                  <p className="text-[9px] font-black uppercase tracking-wider theme-muted">
                    Retention
                  </p>

                  <p className="mt-2 text-sm font-black">
                    {
                      data.backup
                        .latestSuccess
                        .retentionDays
                    }{' '}
                    days
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-5 rounded-xl border border-dashed border-sky-400/20 p-5 text-sm text-[var(--theme-text-secondary)]">
                No successful production backup has reported yet. Configure the backup runner before launch.
              </div>
            )}

            {data.backup
              .latestFailure ? (
              <details className="mt-4 rounded-xl border border-red-400/15 bg-red-400/[0.03] p-4">
                <summary className="cursor-pointer text-sm font-black text-red-700 dark:text-red-300">
                  Latest backup failure
                </summary>

                <p className="mt-3 text-xs leading-5 text-[var(--theme-text-secondary)]">
                  {new Date(
                    data.backup
                      .latestFailure
                      .completedAt,
                  ).toLocaleString()}
                  {' · '}
                  {
                    data.backup
                      .latestFailure
                      .errorMessage ??
                    'No failure detail was reported.'
                  }
                </p>
              </details>
            ) : null}
          </FcPanel>
        </>
      ) : !error ? (
        <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)]">
          Checking production services...
        </FcPanel>
      ) : null}
    </SecondaryFeaturePage>
  );
}
