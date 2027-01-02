'use client';

import {
  FormEvent,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';

import {
  SecondaryFeaturePage,
} from '@/components/fc/secondary-feature-page';

import {
  authenticatedRequest,
} from '@/lib/auth-client';
import { safeHttpUrl } from '@/lib/safe-url';

interface FairPlayPolicy {
  kind: string;
  points: number;
  activeDays: number;
  title: string;
}

interface FairPlayData {
  summary: {
    score: number;
    status: string;
    baseScore: number;
    activePointsDelta: number;
    activeEvents: number;
    activePenaltyEvents: number;
    activeWarnings: number;
    commendations: number;
    lastUpdatedAt: string | null;
    automaticPenalty: boolean;
  };

  policy:
    FairPlayPolicy[];

  events: Array<{
    id: string;
    kind: string;
    pointsDelta: number;
    title: string;
    reason: string;
    evidenceUrl: string | null;
    issuedAt: string;
    expiresAt: string | null;
    revokedAt: string | null;
    revocationNote: string | null;
    active: boolean;

    league: {
      id: string;
      name: string;
      logoUrl: string | null;
    };

    issuedBy: {
      id: string;
      name: string;
      playerCode: string | null;
    };

    appeal: {
      id: string;
      reason: string;
      status: string;
      resolutionNote: string | null;
      resolvedAt: string | null;
      createdAt: string;
    } | null;
  }>;
}

function statusTone(
  status:
    string,
) {
  if (
    status ===
    'EXEMPLARY'
  ) {
    return 'emerald' as const;
  }

  if (
    status ===
    'GOOD_STANDING'
  ) {
    return 'cyan' as const;
  }

  if (
    status ===
    'CAUTION'
  ) {
    return 'amber' as const;
  }

  return 'red' as const;
}

export default function FairPlayPage() {
  const [
    data,
    setData,
  ] =
    useState<FairPlayData | null>(
      null,
    );

  const [
    error,
    setError,
  ] =
    useState('');

  const [
    message,
    setMessage,
  ] =
    useState('');

  const [
    appealEventId,
    setAppealEventId,
  ] =
    useState<string | null>(
      null,
    );

  const [
    appealReason,
    setAppealReason,
  ] =
    useState('');

  const [
    busy,
    setBusy,
  ] =
    useState(false);

  const appealInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!appealEventId) return;
    appealInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    appealInputRef.current?.focus();
  }, [appealEventId]);

  async function load() {
    try {
      const response =
        await authenticatedRequest<{
          success: true;
          data: FairPlayData;
          error: null;
        }>(
          '/fair-play/me',
        );

      setData(
        response.data,
      );

      setError(
        '',
      );
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load Fair Play.',
      );
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function submitAppeal(
    event:
      FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (
      !appealEventId ||
      busy
    ) {
      return;
    }

    setBusy(
      true,
    );

    setError(
      '',
    );

    setMessage(
      '',
    );

    try {
      await authenticatedRequest(
        '/fair-play/events/' +
          appealEventId +
          '/appeal',
        {
          method:
            'POST',

          body:
            JSON.stringify({
              reason:
                appealReason
                  .trim(),
            }),
        },
      );

      setMessage(
        'Fair Play appeal submitted.',
      );

      setAppealEventId(
        null,
      );

      setAppealReason(
        '',
      );

      await load();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to submit appeal.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }

  return (
    <SecondaryFeaturePage
      eyebrow="FC Arena"
      title="Fair Play"
      subtitle="Transparent competition conduct record with fixed policy values, expiry and appeal rights."
      backHref="/more"
      backLabel="More"
      action={
        data ? (
          <FcStatusBadge
            label={
              data.summary
                .status
                .replaceAll(
                  '_',
                  ' ',
                )
            }
            tone={
              statusTone(
                data.summary
                  .status,
              )
            }
          />
        ) : null
      }
    >
      {error ? (
        <FcPanel className="border-[var(--theme-danger)]/35 bg-[var(--theme-danger-soft)] p-4 text-sm font-medium text-[var(--theme-danger)]">
          {
            error
          }
        </FcPanel>
      ) : null}

      {message ? (
        <FcPanel className="border-[var(--theme-success)]/35 bg-[var(--theme-success-soft)] p-4 text-sm font-black text-[var(--theme-success)]">
          ✓ {
            message
          }
        </FcPanel>
      ) : null}

      {data ? (
        <>
          <FcPanel className="overflow-hidden p-5 sm:p-6">
            <div className="grid gap-6 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center">
              {(() => {
                const clamped = Math.max(0, Math.min(100, data.summary.score));
                const radius = 58;
                const circumference = 2 * Math.PI * radius;
                const offset = circumference * (1 - clamped / 100);
                const ringColor =
                  data.summary.status === 'EXEMPLARY'
                    ? '#22c55e'
                    : data.summary.status === 'GOOD_STANDING'
                      ? '#38bdf8'
                      : data.summary.status === 'CAUTION'
                        ? '#f59e0b'
                        : '#ef4444';
                return (
                  <div className="relative mx-auto grid h-36 w-36 shrink-0 place-items-center lg:mx-0">
                    <svg className="h-36 w-36 -rotate-90" viewBox="0 0 136 136" aria-hidden="true">
                      <circle
                        cx="68"
                        cy="68"
                        r={radius}
                        fill="none"
                        stroke="var(--theme-border)"
                        strokeWidth="10"
                      />
                      <circle
                        cx="68"
                        cy="68"
                        r={radius}
                        fill="none"
                        stroke={ringColor}
                        strokeWidth="10"
                        strokeLinecap="round"
                        strokeDasharray={circumference}
                        strokeDashoffset={offset}
                      />
                    </svg>
                    <div className="absolute inset-0 grid place-content-center text-center">
                      <p className="theme-text text-4xl font-black tabular-nums leading-none">
                        {data.summary.score}
                      </p>
                      <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.14em] theme-muted">
                        / 100
                      </p>
                    </div>
                  </div>
                );
              })()}

              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                  Reputation Summary
                </p>

                <h2 className="mt-2 text-2xl font-black">
                  {
                    data.summary
                      .status
                      .replaceAll(
                        '_',
                        ' ',
                      )
                  }
                </h2>

                <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                  Every player starts at 100. Only explicit admin-issued Fair Play events can change the score. Reports, disputes, losses and normal result corrections never reduce it automatically.
                </p>

                <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    [
                      'Active Delta',
                      (
                        data.summary
                          .activePointsDelta >
                        0
                          ? '+'
                          : ''
                      ) +
                      data.summary
                        .activePointsDelta,
                    ],
                    [
                      'Penalties',
                      data.summary
                        .activePenaltyEvents,
                    ],
                    [
                      'Warnings',
                      data.summary
                        .activeWarnings,
                    ],
                    [
                      'Commendations',
                      data.summary
                        .commendations,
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
                        <p className="text-lg font-black tabular-nums">
                          {
                            item[1]
                          }
                        </p>

                        <p className="mt-1 text-[11px] font-bold uppercase tracking-wider theme-muted">
                          {
                            item[0]
                          }
                        </p>
                      </div>
                    ),
                  )}
                </div>
              </div>
            </div>
          </FcPanel>

          <section className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
            <FcPanel className="overflow-hidden">
              <div className="border-b border-[var(--theme-border)] p-5">
                <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                  Your Record
                </p>

                <h2 className="mt-1 text-xl font-black">
                  Fair Play Events
                </h2>
              </div>

              <div className="divide-y divide-[var(--theme-border)]">
                {data.events.map(
                  (
                    item,
                  ) => (
                    <div
                      key={
                        item.id
                      }
                      className="p-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-black">
                              {
                                item.title
                              }
                            </p>

                            <FcStatusBadge
                              label={
                                item.active
                                  ? 'ACTIVE'
                                  : item.revokedAt
                                    ? 'REVOKED'
                                    : 'EXPIRED'
                              }
                              tone={
                                item.active
                                  ? item.pointsDelta <
                                    0
                                    ? 'amber'
                                    : item.pointsDelta >
                                        0
                                      ? 'emerald'
                                      : 'slate'
                                  : 'slate'
                              }
                            />
                          </div>

                          <p className="mt-1 text-xs text-[var(--theme-text-secondary)]">
                            {
                              item
                                .league
                                .name
                            }{' '}
                            · Issued by{' '}
                            {
                              item
                                .issuedBy
                                .name
                            }
                          </p>
                        </div>

                        <span
                          className={
                            item.pointsDelta >
                            0
                              ? 'text-xl font-black text-emerald-400'
                              : item.pointsDelta <
                                  0
                                ? 'text-xl font-black text-[var(--theme-primary)]'
                                : 'text-xl font-black text-[var(--theme-text-secondary)]'
                          }
                        >
                          {
                            item.pointsDelta >
                            0
                              ? '+'
                              : ''
                          }
                          {
                            item.pointsDelta
                          }
                        </span>
                      </div>

                      <p className="mt-3 text-sm leading-6 text-[var(--theme-text-secondary)]">
                        {
                          item.reason
                        }
                      </p>

                      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] theme-muted">
                        <span>
                          Issued{' '}
                          {new Date(
                            item.issuedAt,
                          ).toLocaleDateString()}
                        </span>

                        {item.expiresAt ? (
                          <span>
                            Expires{' '}
                            {new Date(
                              item.expiresAt,
                            ).toLocaleDateString()}
                          </span>
                        ) : null}

                        {(() => {
                          const safeEvidenceUrl = safeHttpUrl(item.evidenceUrl);
                          return safeEvidenceUrl ? (
                            <a
                              href={safeEvidenceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-black text-[var(--theme-primary)]"
                            >
                              Evidence ↗
                            </a>
                          ) : null;
                        })()}
                      </div>

                      {item.appeal ? (
                        <div className="mt-4 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                          <div className="flex items-center justify-between gap-3">
                            <p className="text-xs font-black">
                              Appeal
                            </p>

                            <FcStatusBadge
                              label={
                                item
                                  .appeal
                                  .status
                              }
                              tone={
                                item
                                  .appeal
                                  .status ===
                                'OVERTURNED'
                                  ? 'emerald'
                                  : item
                                      .appeal
                                      .status ===
                                    'PENDING'
                                    ? 'amber'
                                    : 'slate'
                              }
                            />
                          </div>

                          <div className="theme-secondary-text mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Appeal decision timeline">
                            <span>Submitted: {new Date(item.appeal.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST</span>
                            {item.appeal.resolvedAt ? (
                              <span>Decision: {new Date(item.appeal.resolvedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST</span>
                            ) : <span>Awaiting an admin decision</span>}
                          </div>

                          {item
                            .appeal
                            .resolutionNote ? (
                            <p className="mt-2 text-xs leading-5 text-[var(--theme-text-secondary)]">
                              {
                                item
                                  .appeal
                                  .resolutionNote
                              }
                            </p>
                          ) : null}
                        </div>
                      ) : item.kind !==
                          'COMMENDATION' &&
                        !item.revokedAt ? (
                        <button
                          type="button"
                          onClick={() => {
                            setAppealEventId(
                              item.id,
                            );
                            setAppealReason(
                              '',
                            );
                          }}
                          className="theme-secondary-button mt-4 min-h-10 rounded-xl border px-4 text-xs font-black"
                        >
                          Appeal this event
                        </button>
                      ) : null}

                      {item.revocationNote ? (
                        <p className="mt-3 text-xs leading-5 font-medium text-[var(--theme-success)]">
                          Revoked: {
                            item.revocationNote
                          }
                        </p>
                      ) : null}
                    </div>
                  ),
                )}

                {data.events
                  .length ===
                  0 ? (
                  <p className="p-8 text-center text-sm text-[var(--theme-text-secondary)]">
                    No Fair Play events recorded. Your record is clean.
                  </p>
                ) : null}
              </div>
            </FcPanel>

            <FcPanel className="p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                Transparent Policy
              </p>

              <h2 className="mt-1 text-xl font-black">
                Fixed Values
              </h2>

              <p className="mt-2 text-xs leading-5 text-[var(--theme-text-secondary)]">
                Admins choose an event type and provide a reason. They cannot manually change its point value or expiry period.
              </p>

              <div className="mt-4 space-y-2">
                {data.policy.map(
                  (
                    policy,
                  ) => (
                    <div
                      key={
                        policy.kind
                      }
                      className="flex items-center justify-between gap-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-black">
                          {
                            policy.title
                          }
                        </p>

                        <p className="mt-1 text-[10px] theme-muted">
                          Active for{' '}
                          {
                            policy.activeDays
                          }{' '}
                          days
                        </p>
                      </div>

                      <span
                        className={
                          policy.points >
                          0
                            ? 'font-black text-emerald-400'
                            : policy.points <
                                0
                              ? 'font-black text-[var(--theme-primary)]'
                              : 'font-black text-[var(--theme-text-secondary)]'
                        }
                      >
                        {
                          policy.points >
                          0
                            ? '+'
                            : ''
                        }
                        {
                          policy.points
                        }
                      </span>
                    </div>
                  ),
                )}
              </div>

              <p className="mt-4 text-[11px] leading-5 theme-muted">
                Score bands: 95–100 Exemplary · 85–94 Good Standing · 70–84 Caution · below 70 Needs Review. These labels do not automatically ban or remove a player from competitions.
              </p>
            </FcPanel>
          </section>

          {appealEventId ? (
            <FcPanel className="border-sky-400/20 p-5">
              <form
                onSubmit={
                  submitAppeal
                }
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                      Appeal
                    </p>

                    <h2 className="mt-1 text-lg font-black">
                      Explain why this event should be reviewed
                    </h2>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setAppealEventId(
                        null,
                      )
                    }
                    className="text-xs font-black text-[var(--theme-text-secondary)]"
                  >
                    Cancel
                  </button>
                </div>

                <textarea
                  ref={appealInputRef}
                  required
                  minLength={10}
                  maxLength={1000}
                  value={
                    appealReason
                  }
                  onChange={(
                    event,
                  ) =>
                    setAppealReason(
                      event
                        .target
                        .value,
                    )
                  }
                  rows={4}
                  placeholder="Give factual context for the admin review..."
                  className="theme-input mt-4 w-full rounded-xl border px-4 py-3 text-sm outline-none"
                />

                <button
                  type="submit"
                  disabled={
                    busy
                  }
                  className="theme-primary-button mt-3 min-h-11 rounded-xl px-5 text-sm font-black disabled:opacity-50"
                >
                  {busy
                    ? 'Submitting...'
                    : 'Submit Appeal'}
                </button>
              </form>
            </FcPanel>
          ) : null}
        </>
      ) : !error ? (
        <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)]">
          Loading Fair Play record...
        </FcPanel>
      ) : null}
    </SecondaryFeaturePage>
  );
}
