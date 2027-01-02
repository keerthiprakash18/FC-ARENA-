'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import { AppShell } from '@/components/app/app-shell';
import { BackHeader } from '@/components/app/back-header';
import { WhatsappGroupCard } from '@/components/tournaments/whatsapp-group-card';

const EventCupCardModal = dynamic(
  () => import('@/components/event-cup/event-cup-card-modal').then((mod) => mod.EventCupCardModal),
  { ssr: false },
);
import {
  buildEventShareMessage,
  formatIstShort,
  formatRemaining,
  getEventCupShareUrl,
  resolveEventTheme,
  type EventCampaignSummary,
} from '@/components/event-cup/event-cup-theme';
import { confirmAction } from '@/components/fc/confirmation-provider';
import { FcEmptyState, FcErrorState, FcLoadingScreen } from '@/components/fc/fc-ui';
import { authenticatedRequest, getCurrentUser, type CurrentUser } from '@/lib/auth-client';
import { ApiError, apiRequest } from '@/lib/api';
import { copyToClipboard } from '@/lib/clipboard';
import { safeWhatsappGroupUrl } from '@/lib/whatsapp-group-url';
import type { EventCupCardData, EventCupCardKind } from '@/lib/event-cup-cards';

interface HubPayload {
  campaign: EventCampaignSummary;
  registrationClosed?: boolean;
  whatsappGroupUrl?: string | null;
  whatsappGroupAdminPreview?: boolean;
  progress: {
    matchesVerified: number;
    matchesPending: number;
    totalGroups: number;
  };
  myEntry: {
    status: 'CONFIRMED' | 'WAITLISTED' | 'WITHDRAWN' | 'DISQUALIFIED';
    slotNumber: number | null;
    waitlistOrder: number | null;
    groupName: string | null;
    maskedGameUid: string | null;
    noShowCount: number;
    extensionsUsed: number;
    joinedAt: string;
  } | null;
  myProfile: {
    playerCode: string;
    inGameName: string | null;
    maskedGameUid: string | null;
    hasGameUid: boolean;
    isVerified: boolean;
  } | null;
  alertOptedIn: boolean;
  myMatches: Array<{
    matchId: string;
    roundName: string;
    status: string;
    scheduledAt: string | null;
    opponentName: string;
    opponentPlayerCode: string | null;
    homeName: string;
    awayName: string;
    myReady: boolean;
    opponentReady: boolean;
    score: { home: number; away: number } | null;
  }>;
  participants?: Array<{
    slotNumber: number;
    displayName: string;
    playerCode: string | null;
    groupName: string | null;
    isVerified: boolean;
  }>;
  groups: Array<{
    id: string;
    name: string;
    rows: Array<{
      registrationId: string;
      playerName: string;
      playerCode: string | null;
      played: number;
      wins: number;
      draws: number;
      losses: number;
      goalDifference: number;
      points: number;
    }>;
  }>;
}

interface LeaderboardPayload {
  kpis: {
    eventSignups: number;
    verifiedActive: number;
    pendingOneMatch: number;
    blockedFraud: number;
  };
  players: Array<{
    rank: number;
    displayName: string;
    playerCode: string;
    verified: number;
    pending: number;
    flagged: number;
  }>;
  creators: Array<{
    rank: number;
    source: string;
    campaign: string;
    signups: number;
    verified: number;
    pending: number;
  }>;
  myReferralCode: string | null;
}

type HubTab = 'OVERVIEW' | 'PLAYERS' | 'GROUPS' | 'REFERRALS';

function EventCupHubInner() {
  const params = useSearchParams();
  const slugParam = params.get('slug') ?? '';

  const [user, setUser] = useState<CurrentUser | null>(null);
  const [hub, setHub] = useState<HubPayload | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload | null>(null);
  const [leaderboardError, setLeaderboardError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [activeTab, setActiveTab] = useState<HubTab>('OVERVIEW');
  const [uidInput, setUidInput] = useState('');
  const [refTab, setRefTab] = useState<'PLAYERS' | 'CREATORS'>('PLAYERS');
  const [utmSource, setUtmSource] = useState('whatsapp');
  const [cardData, setCardData] = useState<EventCupCardData | null>(null);
  const [joinedWhatsappModal, setJoinedWhatsappModal] = useState<{
    slotNumber: number | null;
    url: string;
  } | null>(null);

  const [claimMatchId, setClaimMatchId] = useState<string | null>(null);
  const [claimKind, setClaimKind] = useState<'WALKOVER' | 'EXTENSION'>('WALKOVER');
  const [claimReason, setClaimReason] = useState('');
  const [claimScreenshot, setClaimScreenshot] = useState('');
  const [playerQuery, setPlayerQuery] = useState('');
  const [showAllPlayers, setShowAllPlayers] = useState(false);
  const [groupQuery, setGroupQuery] = useState('');
  const [showAllGroups, setShowAllGroups] = useState(false);

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const current = await getCurrentUser({ signal }).catch(() => null);
      if (signal?.aborted) return;
      setUser(current);

      let targetSlug = slugParam;
      if (!targetSlug) {
        const activeRes = current
          ? await authenticatedRequest<{ data: { campaign: EventCampaignSummary | null } }>(
              '/event-cup/active/me',
              { signal },
            )
          : await apiRequest<{ data: { campaign: EventCampaignSummary | null } }>(
              '/event-cup/active',
              { signal },
            );
        if (signal?.aborted) return;
        if (!activeRes.data.campaign) {
          setHub(null);
          setLeaderboard(null);
          return;
        }
        targetSlug = activeRes.data.campaign.slug;
      }

      const loadLeaderboard = async () => {
        const publicPath = `/event-cup/campaigns/${encodeURIComponent(targetSlug)}/leaderboard`;
        if (current) {
          try {
            const meRes = await authenticatedRequest<{ data: LeaderboardPayload }>(
              `/event-cup/campaigns/${encodeURIComponent(targetSlug)}/leaderboard/me`,
              { signal },
            );
            return meRes.data;
          } catch (err) {
            const status = err instanceof ApiError ? err.status : undefined;
            if (status !== 401 && status !== 404) throw err;
          }
        }
        const pubRes = await apiRequest<{ data: LeaderboardPayload }>(publicPath, { signal });
        return pubRes.data;
      };

      const [hubRes, lbSettled] = await Promise.all([
        current
          ? authenticatedRequest<{ data: HubPayload }>(
              `/event-cup/campaigns/${encodeURIComponent(targetSlug)}/me`,
              { signal },
            )
          : apiRequest<{ data: HubPayload }>(
              `/event-cup/campaigns/${encodeURIComponent(targetSlug)}`,
              { signal },
            ),
        loadLeaderboard()
          .then((data) => ({ ok: true as const, data }))
          .catch((err) => ({
            ok: false as const,
            error: err instanceof Error ? err.message : 'Unable to load referral leaderboard.',
          })),
      ]);
      if (signal?.aborted) return;
      setHub(hubRes.data);
      if (lbSettled.ok) {
        setLeaderboard(lbSettled.data);
        setLeaderboardError('');
      } else {
        setLeaderboard(null);
        setLeaderboardError(lbSettled.error);
      }
    } catch (err) {
      if (!signal?.aborted) {
        setError(err instanceof Error ? err.message : 'Unable to load Event Cup.');
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [slugParam]);

  useEffect(() => {
    const controller = new AbortController();
    void loadAll(controller.signal);
    return () => controller.abort();
  }, [loadAll]);

  const campaign = hub?.campaign ?? null;
  const theme = resolveEventTheme(campaign?.theme);
  const trackedLink = useMemo(() => {
    const code = leaderboard?.myReferralCode || hub?.myProfile?.playerCode || user?.player?.playerCode || '';
    if (!code || !campaign) return '';
    return `https://fcarena.in/register?ref=${encodeURIComponent(code)}&utm_source=${encodeURIComponent(utmSource.trim() || 'whatsapp')}&utm_campaign=${encodeURIComponent(campaign.slug)}`;
  }, [leaderboard?.myReferralCode, hub?.myProfile?.playerCode, user?.player?.playerCode, utmSource, campaign]);

  async function handleRegister(e?: FormEvent) {
    e?.preventDefault();
    if (!campaign || busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const nonce =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 10)}`;
      const idempotencyKey = `web-${campaign.id}-${user?.id ?? 'anon'}-${nonce}`;
      const res = await authenticatedRequest<{
        data: {
          entry: { status: string; slotNumber: number | null; waitlistOrder: number | null };
          whatsappGroupUrl?: string | null;
        };
      }>(`/event-cup/campaigns/${encodeURIComponent(campaign.slug)}/register`, {
        method: 'POST',
        body: JSON.stringify({
          ...(uidInput.trim() ? { gameUid: uidInput.trim() } : {}),
          idempotencyKey,
        }),
      });
      const safeWa = safeWhatsappGroupUrl(res.data.whatsappGroupUrl);
      setNotice(
        res.data.entry.status === 'CONFIRMED'
          ? safeWa
            ? `Slot #${res.data.entry.slotNumber} confirmed! Join the official WhatsApp group or save your Entry Pass PNG.`
            : `Slot #${res.data.entry.slotNumber} confirmed! Save your Entry Pass PNG below.`
          : `Cup is full — you are Waitlist #${res.data.entry.waitlistOrder}. You will auto-promote FIFO if a slot opens.`,
      );
      if (res.data.entry.status === 'CONFIRMED' && safeWa) {
        setJoinedWhatsappModal({ slotNumber: res.data.entry.slotNumber, url: safeWa });
      }
      setUidInput('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleWithdraw() {
    if (!campaign || busy) return;
    const confirmed = await confirmAction({
      title: 'Withdraw from Event Cup?',
      description: `Leave "${campaign.name}"? Your slot will be released immediately and given to the waitlist if applicable.`,
      confirmLabel: 'Withdraw',
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await authenticatedRequest(
        `/event-cup/campaigns/${encodeURIComponent(campaign.slug)}/withdraw`,
        { method: 'POST' },
      );
      setNotice('You have withdrawn from this Event Cup.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not withdraw.');
    } finally {
      setBusy(false);
    }
  }

  async function handleOptInAlert() {
    if (!campaign || busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await authenticatedRequest(
        `/event-cup/campaigns/${encodeURIComponent(campaign.slug)}/alert-opt-in`,
        { method: 'POST' },
      );
      setNotice('Subscribed! We will alert you when the next Event Cup opens.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in to enable Event Cup alerts.');
    } finally {
      setBusy(false);
    }
  }

  async function openShareCard(kind: EventCupCardKind) {
    if (!campaign || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await authenticatedRequest<{ data: EventCupCardData }>(
        `/event-cup/campaigns/${encodeURIComponent(campaign.slug)}/share-card?kind=${kind}`,
      );
      setCardData(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in to generate your Event Cup card.');
    } finally {
      setBusy(false);
    }
  }

  async function submitMatchClaim(e: FormEvent) {
    e.preventDefault();
    if (!campaign || !claimMatchId || busy) return;
    const trimmedShot = claimScreenshot.trim();
    if (claimKind === 'WALKOVER' && trimmedShot && !/^https:\/\/\S+/i.test(trimmedShot)) {
      setError('Screenshot proof link must start with https://');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const path =
        claimKind === 'WALKOVER'
          ? `/event-cup/campaigns/${encodeURIComponent(campaign.slug)}/matches/${encodeURIComponent(claimMatchId)}/walkover-claim`
          : `/event-cup/campaigns/${encodeURIComponent(campaign.slug)}/matches/${encodeURIComponent(claimMatchId)}/extension-request`;
      await authenticatedRequest(path, {
        method: 'POST',
        body: JSON.stringify({
          reason: claimReason.trim(),
          ...(claimKind === 'WALKOVER' && trimmedShot ? { screenshotUrl: trimmedShot } : {}),
        }),
      });
      setNotice(
        claimKind === 'WALKOVER'
          ? 'Walkover claim submitted for Owner review.'
          : 'Extension request submitted for Owner review.',
      );
      setClaimMatchId(null);
      setClaimReason('');
      setClaimScreenshot('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit request.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcLoadingScreen label="Loading Official Event Cup…" embedded />
      </AppShell>
    );
  }

  if (!campaign) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <div className="mx-auto max-w-3xl space-y-5">
          <BackHeader backHref="/dashboard" backLabel="Home" eyebrow="FC ARENA" title="Official Event Cup" />
          {error ? (
            <FcErrorState message={error} onRetry={() => void loadAll()} />
          ) : (
            <FcEmptyState
              title="Next Event Cup Coming Soon"
              description="No active Monthly Event Cup is open right now. Check back soon or explore league cups."
              actionLabel="Browse Tournaments"
              actionHref="/tournaments"
            />
          )}
        </div>
      </AppShell>
    );
  }

  const pct =
    campaign.slotCap > 0
      ? Math.min(100, Math.round((campaign.slotsFilled / campaign.slotCap) * 100))
      : 0;
  const isDraft = campaign.status === 'DRAFT';
  const isArchived = campaign.status === 'ARCHIVED';
  const isOpen = campaign.status === 'OPEN' && !hub?.registrationClosed;
  const isDrawing = campaign.status === 'OPEN' && Boolean(hub?.registrationClosed);
  const isLive = campaign.status === 'LIVE';
  const isDone = campaign.status === 'COMPLETED';
  const activeStageIndex = isDraft || isArchived ? -1 : isOpen || isDrawing ? 0 : isLive ? 1 : 3;
  const stages =
    campaign.competitionFormat === 'SINGLE_ELIMINATION'
      ? [
          { key: 'REG', short: 'Reg', sub: 'Open' },
          { key: 'GROUPS', short: 'R1/R2', sub: 'Knockout' },
          { key: 'KO', short: 'Semis', sub: 'Top 4' },
          { key: 'FINAL', short: 'Final', sub: 'Champion' },
        ]
      : campaign.competitionFormat === 'LEAGUE_ROUND_ROBIN' ||
          campaign.competitionFormat === 'DOUBLE_ROUND_ROBIN'
        ? [
            { key: 'REG', short: 'Reg', sub: 'Open' },
            { key: 'GROUPS', short: 'League', sub: 'Table' },
            { key: 'KO', short: 'Race', sub: 'Pts / GD' },
            { key: 'FINAL', short: 'Proof', sub: 'Prize' },
          ]
        : [
            { key: 'REG', short: 'Reg', sub: 'Open' },
            { key: 'GROUPS', short: 'Groups', sub: 'Stage 1' },
            { key: 'KO', short: 'KO', sub: 'Stage 2' },
            { key: 'FINAL', short: 'Final', sub: 'Champion' },
          ];

  const tabs: Array<{ key: HubTab; label: string; count?: number }> = [
    { key: 'OVERVIEW', label: 'Overview' },
    { key: 'PLAYERS', label: 'Players', count: hub?.participants?.length ?? 0 },
    { key: 'GROUPS', label: 'Groups', count: hub?.groups.length ?? 0 },
    { key: 'REFERRALS', label: 'Referrals' },
  ];

  return (
    <AppShell currentUser={user ?? undefined}>
      <div className="mx-auto max-w-4xl space-y-4 pb-12">
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/dashboard"
            className="inline-flex min-h-10 items-center rounded-full border border-[var(--theme-border)] bg-[var(--theme-surface)] px-3.5 text-xs font-bold text-[var(--theme-text)]"
          >
            ← Home
          </Link>
          {user?.role === 'SUPER_ADMIN' ? (
            <Link
              href="/admin/event-cup"
              className="inline-flex min-h-10 items-center rounded-full border border-[#D9B977]/60 px-3.5 text-xs font-extrabold shadow-sm"
              style={{ backgroundColor: '#0C1722', color: '#D9B977' }}
            >
              Owner Studio →
            </Link>
          ) : null}
        </div>

        {error ? (
          <div role="alert" className="rounded-2xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-700 dark:text-rose-200">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div role="status" className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-800 dark:text-emerald-200">
            {notice}
          </div>
        ) : null}

        {/* Broadcast Trophy Poster Hero */}
        <section
          className="relative overflow-hidden rounded-[24px] border border-[#D9B977]/45 shadow-2xl"
          style={{ backgroundColor: '#070C12', color: '#F3F6F5' }}
        >
          <div className="relative h-64 w-full overflow-hidden sm:h-72">
            <img
              src="/brand/event-cup-trophy-v1.webp"
              alt="FC ARENA Event Cup Trophy"
              className="h-full w-full object-cover object-[74%_center]"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(7,12,18,0.18) 0%, rgba(7,12,18,0.42) 55%, #070C12 100%)',
              }}
            />
            <div
              aria-hidden="true"
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(90deg, rgba(7,12,18,0.9) 0%, rgba(7,12,18,0.45) 52%, transparent 100%)',
              }}
            />

            <div className="absolute left-4 top-4 flex flex-wrap items-center gap-1.5">
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/45 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.12em] backdrop-blur-sm"
                style={{ backgroundColor: 'rgba(6,78,59,0.58)', color: '#A7F3D0' }}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                {isDraft
                  ? 'Draft'
                  : isArchived
                    ? 'Archived'
                    : isOpen
                      ? campaign.isFull
                        ? 'Full · Waitlist'
                        : 'Open Now'
                      : isDrawing
                        ? 'Draw Soon'
                        : isLive
                          ? 'Live'
                          : 'Completed'}
              </span>
              <span
                className="rounded-full border border-[#D9B977]/50 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.1em] backdrop-blur-sm"
                style={{ backgroundColor: 'rgba(12,23,34,0.72)', color: '#D9B977' }}
              >
                Free Entry
              </span>
            </div>

            <div className="absolute inset-x-4 bottom-2 max-w-[260px] sm:max-w-md">
              <p className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: '#D9B977' }}>
                {campaign.editionLabel}
              </p>
              <h1
                className="mt-1 text-3xl font-black leading-[1.06] tracking-tight [overflow-wrap:anywhere] sm:text-4xl"
                style={{ color: '#FFFFFF' }}
              >
                {campaign.name}
              </h1>
              <p className="mt-1.5 text-xs font-medium" style={{ color: '#CBD5E1' }}>
                {campaign.slotCap} Slots · {campaign.formatLabel || 'Custom Format'} · {campaign.windowStartHourIst}:00 AM IST Daily
              </p>
              {campaign.startAt || campaign.registrationDeadlineAt ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {campaign.startAt ? (
                    <span
                      className="rounded-lg border border-[#D9B977]/45 px-2.5 py-0.5 text-[10px] font-bold"
                      style={{ backgroundColor: 'rgba(12,23,34,0.82)', color: '#F0D38F' }}
                    >
                      Starts {formatIstShort(campaign.startAt)}
                    </span>
                  ) : null}
                  {campaign.registrationDeadlineAt ? (
                    <span
                      className="rounded-lg border border-white/20 px-2.5 py-0.5 text-[10px] font-semibold"
                      style={{ backgroundColor: 'rgba(12,23,34,0.72)', color: '#E2E8F0' }}
                    >
                      Reg closes {formatIstShort(campaign.registrationDeadlineAt)}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <div className="space-y-3.5 px-4 pb-4 pt-2 sm:px-6 sm:pb-6">
            {/* Sleek Slot Bar */}
            <div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold" style={{ color: '#CBD5E1' }}>
                  {isLive
                    ? `${hub?.progress.matchesVerified ?? 0} verified · ${hub?.progress.matchesPending ?? 0} pending`
                    : isDone
                      ? `${campaign.slotsFilled} players competed`
                      : `Closes ${formatIstShort(campaign.registrationDeadlineAt)}`}
                </span>
                <span className="font-black tabular-nums" style={{ color: '#D9B977' }}>
                  {campaign.slotsFilled} / {campaign.slotCap}
                  {isOpen
                    ? campaign.isFull
                      ? ` · WL ${campaign.waitlistCount}`
                      : ` · ${campaign.slotsLeft} left`
                    : ''}
                </span>
              </div>
              <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-white/12">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${pct}%`,
                    background: `linear-gradient(90deg, ${theme.accent}, ${theme.gold})`,
                  }}
                />
              </div>
            </div>

            {/* Entry Status / CTA */}
            {hub?.myEntry && ['CONFIRMED', 'WAITLISTED'].includes(hub.myEntry.status) ? (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-400/35 px-3.5 py-3"
                style={{ backgroundColor: 'rgba(16,185,129,0.12)' }}
              >
                <div className="min-w-0">
                  <p className="text-sm font-black" style={{ color: '#A7F3D0' }}>
                    {hub.myEntry.status === 'CONFIRMED'
                      ? `Slot #${hub.myEntry.slotNumber ?? '—'} Confirmed${hub.myEntry.groupName ? ` · ${hub.myEntry.groupName}` : ''}`
                      : `Waitlist #${hub.myEntry.waitlistOrder ?? '—'} (FIFO)`}
                  </p>
                  <p className="text-[11px]" style={{ color: '#CBD5E1' }}>
                    UID <span className="font-mono">{hub.myEntry.maskedGameUid || '••••'}</span>
                    {hub.myEntry.noShowCount > 0 ? ` · No-shows ${hub.myEntry.noShowCount}/2` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void openShareCard(isLive ? 'SEMI_FINAL' : 'ENTRY_PASS')}
                    className="min-h-10 rounded-full px-4 text-xs font-extrabold shadow-sm"
                    style={{
                      background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)',
                      color: '#0B141E',
                    }}
                  >
                    Share 4:5 PNG
                  </button>
                  {isOpen ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleWithdraw()}
                      className="min-h-10 rounded-full border border-white/25 px-3.5 text-xs font-semibold"
                      style={{ color: '#FFFFFF', backgroundColor: 'rgba(255,255,255,0.08)' }}
                    >
                      Withdraw
                    </button>
                  ) : null}
                </div>
              </div>
            ) : isOpen ? (
              user ? (
                <form onSubmit={(e) => void handleRegister(e)} className="flex flex-col gap-2 sm:flex-row">
                  {!hub?.myProfile?.hasGameUid ? (
                    <input
                      value={uidInput}
                      onChange={(e) => setUidInput(e.target.value)}
                      required
                      minLength={4}
                      placeholder="FC Mobile Game UID (duplicate guard)"
                      className="min-h-11 flex-1 rounded-xl border border-white/20 bg-white/8 px-3.5 text-sm placeholder:text-[#94A3B8]"
                      style={{ color: '#FFFFFF' }}
                    />
                  ) : null}
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-11 flex-1 rounded-xl px-5 text-sm font-extrabold shadow-md disabled:opacity-50"
                    style={{
                      background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)',
                      color: '#0B141E',
                    }}
                  >
                    {busy ? 'Securing slot…' : campaign.isFull ? 'Join Free Waitlist' : 'Claim Free Slot →'}
                  </button>
                </form>
              ) : (
                <Link
                  href={`/register?slug=${encodeURIComponent(slugParam || campaign.slug)}`}
                  className="flex min-h-11 w-full items-center justify-center rounded-xl px-5 text-sm font-extrabold"
                  style={{
                    background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)',
                    color: '#0B141E',
                  }}
                >
                  Sign Up Free to Claim Slot →
                </Link>
              )
            ) : null}

            {/* Slim Action Row */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  const shareUrl = getEventCupShareUrl(campaign);
                  const msg = buildEventShareMessage(campaign);
                  if (typeof navigator !== 'undefined' && navigator.share) {
                    void navigator.share({ title: campaign.name, text: msg, url: shareUrl }).catch(() => {
                      void copyToClipboard(msg).then((ok) =>
                        ok
                          ? setNotice('Invite link & schedule copied!')
                          : setError('Could not copy automatically.'),
                      );
                    });
                  } else {
                    void copyToClipboard(msg).then((ok) =>
                      ok
                        ? setNotice('Invite link & schedule copied!')
                        : setError('Could not copy automatically.'),
                    );
                  }
                }}
                className="inline-flex min-h-10 items-center rounded-full border border-[#D9B977]/55 px-3.5 text-xs font-extrabold"
                style={{ color: '#F0D38F', backgroundColor: 'rgba(217,185,119,0.14)' }}
              >
                Share Link
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(buildEventShareMessage(campaign))}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center rounded-full border border-emerald-400/45 px-3.5 text-xs font-bold"
                style={{ color: '#A7F3D0', backgroundColor: 'rgba(16,185,129,0.14)' }}
              >
                WhatsApp
              </a>
              <Link
                href={campaign.watchUrl}
                className="inline-flex min-h-10 items-center rounded-full border border-white/25 px-3.5 text-xs font-bold"
                style={{ color: '#FFFFFF', backgroundColor: 'rgba(255,255,255,0.06)' }}
              >
                Live Watch →
              </Link>
              {isDone ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void openShareCard('CHAMPION')}
                  className="min-h-10 rounded-full px-3.5 text-xs font-extrabold"
                  style={{
                    background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)',
                    color: '#0B141E',
                  }}
                >
                  Champion Card
                </button>
              ) : null}
              <button
                type="button"
                disabled={busy || hub?.alertOptedIn}
                onClick={() => void handleOptInAlert()}
                className="min-h-10 rounded-full border border-[#D9B977]/45 px-3.5 text-xs font-bold disabled:opacity-75"
                style={{ color: '#D9B977', backgroundColor: 'rgba(217,185,119,0.08)' }}
              >
                {hub?.alertOptedIn ? '✓ Alerts On' : 'Notify Next Cup'}
              </button>
            </div>

            <p className="text-[10px] leading-snug" style={{ color: '#94A3B8' }}>
              {campaign.disclaimerText}
            </p>
          </div>
        </section>

        {/* Slim Horizontal 4-Stage Stepper */}
        <section
          aria-label="Event stages"
          className="grid grid-cols-4 gap-1.5 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-2"
        >
          {stages.map((st, idx) => {
            const active = activeStageIndex >= 0 && idx === activeStageIndex;
            const past = activeStageIndex >= 0 && idx < activeStageIndex;
            return (
              <div
                key={st.key}
                className="rounded-xl px-1.5 py-2 text-center"
                style={
                  active
                    ? { backgroundColor: '#0C1722', color: '#D9B977', border: '1px solid rgba(217,185,119,0.5)' }
                    : undefined
                }
              >
                <p
                  className={`text-[11px] font-black leading-none ${active ? '' : past ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--theme-text)]'}`}
                >
                  {idx + 1}. {st.short}
                </p>
                <p
                  className={`mt-1 text-[9px] font-semibold ${active ? '' : 'text-[var(--theme-text-secondary)]'}`}
                  style={active ? { color: '#CBD5E1' } : undefined}
                >
                  {st.sub}
                </p>
              </div>
            );
          })}
        </section>

        {/* Clean Segmented Tabs (Zero Endless Scroll!) */}
        <nav
          role="tablist"
          aria-label="Event Cup sections"
          className="grid grid-cols-4 gap-1 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-1.5"
        >
          {tabs.map((t) => {
            const selected = activeTab === t.key;
            return (
              <button
                key={t.key}
                role="tab"
                type="button"
                aria-selected={selected}
                onClick={() => setActiveTab(t.key)}
                className={`flex min-h-10 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-extrabold transition sm:flex-row sm:gap-1 sm:px-1.5 sm:text-xs ${
                  selected ? '' : 'text-[var(--theme-text-secondary)] hover:text-[var(--theme-text)]'
                }`}
                style={
                  selected
                    ? { background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }
                    : undefined
                }
              >
                <span className="truncate">{t.label}</span>
                {t.count !== undefined && t.count > 0 ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold leading-none tabular-nums ${
                      selected
                        ? 'bg-black/15 text-[#0B141E]'
                        : 'bg-[var(--theme-elevated)] text-[var(--theme-text-secondary)]'
                    }`}
                  >
                    {t.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'OVERVIEW' ? (
          <div className="space-y-4">
            {/* Persistent Confirmed-Player WhatsApp Group Join Card */}
            {hub?.whatsappGroupUrl ? (
              <WhatsappGroupCard
                url={hub.whatsappGroupUrl}
                title={`Join ${campaign.name} WhatsApp Group`}
                subtitle="Only confirmed players can see this link. Please do not forward it outside the tournament."
                adminPreview={Boolean(hub.whatsappGroupAdminPreview)}
              />
            ) : null}

            {/* Winner Prize Delivery Proof */}
            {campaign.proof ? (
              <section className="rounded-[20px] border border-emerald-500/40 bg-[var(--theme-surface)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-emerald-700 dark:text-emerald-300">
                      ✓ Prize Delivery Proof Verified
                    </p>
                    <h2 className="mt-1 text-xl font-black text-[var(--theme-text)] [overflow-wrap:anywhere]">
                      {campaign.proof.winnerName}
                      {campaign.proof.finalScoreLabel ? ` · ${campaign.proof.finalScoreLabel}` : ''}
                    </h2>
                  </div>
                  <span
                    className="rounded-xl border border-[#D9B977]/45 px-3 py-1.5 font-mono text-xs font-bold"
                    style={{ backgroundColor: '#0C1722', color: '#D9B977' }}
                  >
                    REF: {campaign.proof.prizeRefId}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-[var(--theme-text-secondary)]">
                  Delivered {formatIstShort(campaign.proof.prizeDeliveredAt)}
                  {campaign.proof.proofNote ? ` · ${campaign.proof.proofNote}` : ''}
                </p>
              </section>
            ) : null}

            {/* Elevated 3-Column Champion Prize Podium */}
            <section className="rounded-[20px] border border-[#D9B977]/35 p-4 shadow-lg" style={{ backgroundColor: '#0C1722', color: '#FFFFFF' }}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-black uppercase tracking-[0.1em]" style={{ color: '#D9B977' }}>
                  Prize Podium
                </h2>
                <span className="text-[11px] font-semibold" style={{ color: '#A7F3D0' }}>
                  100% Free Entry
                </span>
              </div>
              <div className="mt-3 grid grid-cols-3 items-end gap-2">
                <div className="flex min-h-[82px] flex-col justify-between rounded-2xl border border-white/12 bg-white/5 p-3 text-center">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider" style={{ color: '#94A3B8' }}>
                    2nd Place
                  </span>
                  <span className="text-xs font-bold leading-snug [overflow-wrap:anywhere]" style={{ color: '#F1F5F9' }}>
                    {campaign.prizes.second}
                  </span>
                </div>
                <div
                  className="flex min-h-[104px] flex-col justify-between rounded-2xl border border-[#D9B977]/70 p-3 text-center shadow-xl"
                  style={{
                    background: 'linear-gradient(180deg, rgba(217,185,119,0.24) 0%, rgba(7,12,18,0.96) 100%)',
                  }}
                >
                  <span className="text-[11px] font-extrabold uppercase tracking-wider" style={{ color: '#F0D38F' }}>
                    ♛ Champion
                  </span>
                  <span className="text-sm font-black leading-snug [overflow-wrap:anywhere]" style={{ color: '#FFFFFF' }}>
                    {campaign.prizes.first}
                  </span>
                </div>
                <div className="flex min-h-[82px] flex-col justify-between rounded-2xl border border-white/12 bg-white/5 p-3 text-center">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider" style={{ color: '#94A3B8' }}>
                    Top Ref
                  </span>
                  <span className="text-[11px] font-bold leading-snug [overflow-wrap:anywhere]" style={{ color: '#F1F5F9' }}>
                    {campaign.prizes.topReferrer}
                  </span>
                </div>
              </div>
              <p className="mt-3 rounded-xl border border-emerald-400/25 px-3 py-2 text-[11px] font-medium" style={{ backgroundColor: 'rgba(16,185,129,0.12)', color: '#A7F3D0' }}>
                🛡 {campaign.safetyNotice}
              </p>
            </section>

            {/* Linked Ballon d'Or Live Race Card */}
            {campaign.ballonSeason ? (
              <section
                className="relative overflow-hidden rounded-[20px] border border-[#D9B977]/50 p-4 shadow-lg"
                style={{ backgroundColor: '#0C1722', color: '#FFFFFF' }}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {campaign.ballonSeason.status === 'LIVE' ? (
                        <span className="ballon-live-dot" aria-hidden="true" />
                      ) : null}
                      <p className="text-[10px] font-extrabold uppercase tracking-[0.14em]" style={{ color: '#D9B977' }}>
                        {campaign.leagueName || 'FC ARENA GLOBAL'} · Ballon d&apos;Or
                      </p>
                    </div>
                    <h2 className="mt-1 text-base font-black leading-snug [overflow-wrap:anywhere]" style={{ color: '#FFFFFF' }}>
                      {campaign.ballonSeason.name}
                    </h2>
                    <p className="mt-0.5 text-xs leading-relaxed" style={{ color: '#CBD5E1' }}>
                      Verified Event Cup matches count automatically (walkovers excluded).
                    </p>
                  </div>
                  <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                    <Link
                      href={`/awards/ballon/${encodeURIComponent(campaign.ballonSeason.id)}?tournament=${encodeURIComponent(campaign.tournamentId)}`}
                      className="inline-flex min-h-10 items-center justify-center rounded-full px-4 text-xs font-extrabold shadow-sm"
                      style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
                    >
                      This Cup Race →
                    </Link>
                    <Link
                      href={`/awards/ballon/${encodeURIComponent(campaign.ballonSeason.id)}`}
                      className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#D9B977]/45 px-3.5 text-xs font-bold"
                      style={{ color: '#D9B977' }}
                    >
                      Full Season
                    </Link>
                  </div>
                </div>
              </section>
            ) : null}

            {/* Tournament Schedule Card */}
            <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4">
              <h2 className="text-sm font-black text-[var(--theme-text)]">Tournament Schedule (IST)</h2>
              <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-secondary)]">Registration Closes</p>
                  <p className="mt-0.5 text-xs font-extrabold text-[var(--theme-text)]">{formatIstShort(campaign.registrationDeadlineAt)}</p>
                </div>
                <div className="rounded-xl border border-[#D9B977]/45 bg-[var(--theme-elevated)] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#8A631F] dark:text-[#D9B977]">Tournament Starts</p>
                  <p className="mt-0.5 text-xs font-extrabold text-[var(--theme-text)]">{formatIstShort(campaign.startAt)}</p>
                </div>
                <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-secondary)]">Grand Final / Ends</p>
                  <p className="mt-0.5 text-xs font-extrabold text-[var(--theme-text)]">{formatIstShort(campaign.endAt)}</p>
                </div>
              </div>
            </section>

            {/* 24h Rules Card */}
            <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-black text-[var(--theme-text)]">24-Hour Match Window</h2>
                <span className="font-mono text-[11px] font-bold text-[#8A631F] dark:text-[#D9B977]">
                  {formatRemaining(campaign.currentWindow.msRemaining)}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--theme-text-secondary)]">
                Every match runs {campaign.windowStartHourIst}:00 AM IST → next day {campaign.windowStartHourIst}:00 AM IST. Ping your opponent in Match Chat, tap Ready &amp; wait {campaign.graceMinutes}m for agreed times. 2 no-shows = auto-DQ. Walkover wins do not count for referral rewards.
              </p>
            </section>

            {/* My Matches */}
            {hub?.myMatches.length ? (
              <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4">
                <h2 className="text-sm font-black text-[var(--theme-text)]">My Event Matches</h2>
                <div className="mt-3 space-y-2.5">
                  {hub.myMatches.map((m) => (
                    <div key={m.matchId} className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#8A631F] dark:text-[#D9B977]">
                            {m.roundName} · {m.status}
                          </p>
                          <p className="mt-0.5 text-sm font-bold text-[var(--theme-text)] [overflow-wrap:anywhere]">
                            {m.homeName} vs {m.awayName}
                          </p>
                          {m.score ? (
                            <p className="mt-0.5 font-mono text-base font-black tabular-nums text-[var(--theme-primary)]">
                              {m.score.home} – {m.score.away}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Link
                            href={`/matches/${encodeURIComponent(m.matchId)}`}
                            className="inline-flex min-h-10 items-center rounded-xl px-3.5 text-xs font-bold"
                            style={{ backgroundColor: '#0C1722', color: '#D9B977' }}
                          >
                            Match Room
                          </Link>
                          {m.status !== 'COMPLETED' && m.status !== 'CANCELLED' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  if (claimMatchId !== m.matchId || claimKind !== 'WALKOVER') {
                                    setClaimReason('');
                                    setClaimScreenshot('');
                                  }
                                  setClaimMatchId(m.matchId);
                                  setClaimKind('WALKOVER');
                                }}
                                className="min-h-10 rounded-xl border border-[var(--theme-border)] px-3 text-xs font-semibold text-[var(--theme-text)]"
                              >
                                No-Show
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (claimMatchId !== m.matchId || claimKind !== 'EXTENSION') {
                                    setClaimReason('');
                                    setClaimScreenshot('');
                                  }
                                  setClaimMatchId(m.matchId);
                                  setClaimKind('EXTENSION');
                                }}
                                className="min-h-10 rounded-xl border border-[var(--theme-border)] px-3 text-xs font-semibold text-[var(--theme-text)]"
                              >
                                +6h
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {claimMatchId ? (
                  <form
                    onSubmit={(e) => void submitMatchClaim(e)}
                    className="mt-4 space-y-3 rounded-2xl border border-[#D9B977]/45 p-4"
                    style={{ backgroundColor: '#0C1722', color: '#FFFFFF' }}
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold" style={{ color: '#D9B977' }}>
                        {claimKind === 'WALKOVER' ? 'Submit No-Show Walkover Claim' : 'Request +6h Extension'}
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          setClaimMatchId(null);
                          setClaimReason('');
                          setClaimScreenshot('');
                        }}
                        className="min-h-9 px-2 text-xs"
                        style={{ color: '#CBD5E1' }}
                      >
                        Cancel
                      </button>
                    </div>
                    <p className="text-xs" style={{ color: '#CBD5E1' }}>
                      {claimKind === 'WALKOVER'
                        ? `Requires proof you pinged your opponent at least ${campaign.graceMinutes}m earlier.`
                        : `Up to ${campaign.maxExtensionsPerPlayer} extension(s) per Event Cup.`}
                    </p>
                    <textarea
                      value={claimReason}
                      onChange={(e) => setClaimReason(e.target.value)}
                      required
                      minLength={5}
                      maxLength={300}
                      rows={2}
                      placeholder="Describe briefly what happened…"
                      className="w-full rounded-xl border border-white/15 bg-black/35 px-3 py-2 text-sm text-white placeholder:text-[#94A3B8]"
                    />
                    {claimKind === 'WALKOVER' ? (
                      <input
                        value={claimScreenshot}
                        onChange={(e) => setClaimScreenshot(e.target.value)}
                        placeholder="Optional HTTPS screenshot proof link"
                        className="min-h-11 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm text-white placeholder:text-[#94A3B8]"
                      />
                    ) : null}
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-11 rounded-xl px-4 text-sm font-extrabold disabled:opacity-50"
                      style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
                    >
                      Submit for Owner Review
                    </button>
                  </form>
                ) : null}
              </section>
            ) : null}
          </div>
        ) : null}

        {/* TAB 2: PLAYERS */}
        {activeTab === 'PLAYERS' ? (
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-black text-[var(--theme-text)]">
                  Confirmed Players ({hub?.participants?.length ?? 0} / {campaign.slotCap})
                </h2>
                <p className="text-[11px] text-[var(--theme-text-secondary)]">
                  Privacy-safe slot board · No emails, phone numbers, or UIDs shown.
                </p>
              </div>
              <input
                value={playerQuery}
                onChange={(e) => setPlayerQuery(e.target.value)}
                placeholder="Search player / code / slot…"
                className="theme-input min-h-10 w-full rounded-xl border px-3 text-xs sm:w-52"
              />
            </div>
            {hub?.participants?.length ? (() => {
              const q = playerQuery.trim().toLowerCase();
              const filtered = hub.participants.filter((p) => {
                if (!q) return true;
                return (
                  p.displayName.toLowerCase().includes(q) ||
                  (p.playerCode?.toLowerCase().includes(q) ?? false) ||
                  (p.groupName?.toLowerCase().includes(q) ?? false) ||
                  String(p.slotNumber).includes(q)
                );
              });
              const visible = showAllPlayers || q ? filtered : filtered.slice(0, 24);
              return (
                <>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {visible.map((p) => (
                      <div
                        key={`${p.slotNumber}-${p.playerCode ?? p.displayName}`}
                        className="flex min-w-0 items-center gap-2.5 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-3 py-2"
                      >
                        <span
                          className="inline-flex h-8 w-10 shrink-0 items-center justify-center rounded-lg text-[11px] font-black tabular-nums"
                          style={{ backgroundColor: '#0C1722', color: '#D9B977' }}
                        >
                          #{p.slotNumber}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[var(--theme-text)]">
                            {p.displayName} {p.isVerified ? '✓' : ''}
                          </p>
                          <p className="truncate font-mono text-[10px] text-[var(--theme-text-secondary)]">
                            {p.playerCode ?? 'Player'}
                            {p.groupName ? ` · ${p.groupName}` : ''}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                  {filtered.length > 24 && !q ? (
                    <button
                      type="button"
                      onClick={() => setShowAllPlayers((prev) => !prev)}
                      className="mt-3 min-h-11 w-full rounded-xl border border-[var(--theme-border)] text-xs font-bold text-[var(--theme-text)]"
                    >
                      {showAllPlayers ? 'Show fewer players' : `Show all ${filtered.length} players`}
                    </button>
                  ) : null}
                </>
              );
            })() : (
              <p className="py-8 text-center text-sm text-[var(--theme-text-secondary)]">
                Slots are opening — be the first to register!
              </p>
            )}
          </section>
        ) : null}

        {/* TAB 3: GROUPS */}
        {activeTab === 'GROUPS' ? (
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-black text-[var(--theme-text)]">
                Groups ({hub?.groups.length ?? 0})
              </h2>
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <input
                  value={groupQuery}
                  onChange={(e) => setGroupQuery(e.target.value)}
                  placeholder="Find group or player…"
                  className="theme-input min-h-10 flex-1 rounded-xl border px-3 text-xs sm:w-48"
                />
                <Link href={campaign.watchUrl} className="whitespace-nowrap text-xs font-bold text-[var(--theme-primary)]">
                  Live Table →
                </Link>
              </div>
            </div>
            {hub?.groups.length ? (() => {
              const gq = groupQuery.trim().toLowerCase();
              const filteredGroups = hub.groups.filter((g) => {
                if (!gq) return true;
                return (
                  g.name.toLowerCase().includes(gq) ||
                  g.rows.some(
                    (r) =>
                      r.playerName.toLowerCase().includes(gq) ||
                      (r.playerCode?.toLowerCase().includes(gq) ?? false),
                  )
                );
              });
              const visibleGroups = showAllGroups || gq ? filteredGroups : filteredGroups.slice(0, 8);
              return (
                <>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {visibleGroups.map((group) => (
                      <div key={group.id} className="overflow-x-auto rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                        <p className="mb-2 text-xs font-extrabold uppercase tracking-wider text-[#8A631F] dark:text-[#D9B977]">
                          {group.name}
                        </p>
                        <table className="w-full text-left text-xs tabular-nums">
                          <thead>
                            <tr className="border-b border-[var(--theme-border)] text-[var(--theme-text-secondary)]">
                              <th className="py-1">Player</th>
                              <th className="py-1 text-right">P</th>
                              <th className="py-1 text-right">GD</th>
                              <th className="py-1 text-right">Pts</th>
                            </tr>
                          </thead>
                          <tbody>
                            {group.rows.map((r) => (
                              <tr key={r.registrationId} className="border-b border-[var(--theme-border)]/50 last:border-0">
                                <td className="max-w-[140px] truncate py-1.5 font-semibold text-[var(--theme-text)]">
                                  {r.playerName}
                                </td>
                                <td className="py-1.5 text-right">{r.played}</td>
                                <td className="py-1.5 text-right">{r.goalDifference}</td>
                                <td className="py-1.5 text-right font-black">{r.points}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                  {filteredGroups.length > 8 && !gq ? (
                    <button
                      type="button"
                      onClick={() => setShowAllGroups((prev) => !prev)}
                      className="mt-3 min-h-11 w-full rounded-xl border border-[var(--theme-border)] text-xs font-bold text-[var(--theme-text)]"
                    >
                      {showAllGroups ? 'Show fewer groups' : `Show all ${filteredGroups.length} groups`}
                    </button>
                  ) : null}
                </>
              );
            })() : (
              <p className="py-8 text-center text-sm text-[var(--theme-text-secondary)]">
                Groups &amp; fixtures will appear here right after registration closes.
              </p>
            )}
          </section>
        ) : null}

        {/* TAB 4: REFERRALS */}
        {activeTab === 'REFERRALS' && !leaderboard ? (
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5 text-center">
            <FcErrorState
              message={leaderboardError || 'Referral leaderboard is currently unavailable.'}
              onRetry={() => void loadAll()}
            />
          </section>
        ) : null}
        {activeTab === 'REFERRALS' && leaderboard ? (
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8A631F] dark:text-[#D9B977]">
                  Anti-Fraud Verified Growth
                </p>
                <h2 className="text-base font-black text-[var(--theme-text)]">Referral Leaderboard</h2>
              </div>
              <div className="flex rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-1">
                {(['PLAYERS', 'CREATORS'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setRefTab(t)}
                    className={`min-h-9 rounded-lg px-3 text-xs font-bold ${
                      refTab === t ? '' : 'text-[var(--theme-text-secondary)]'
                    }`}
                    style={refTab === t ? { backgroundColor: '#0C1722', color: '#D9B977' } : undefined}
                  >
                    {t === 'PLAYERS' ? 'Players' : 'Creators'}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-4 gap-2">
              {[
                ['Signups', leaderboard.kpis.eventSignups],
                ['Verified', leaderboard.kpis.verifiedActive],
                ['Pending', leaderboard.kpis.pendingOneMatch],
                ['Blocked', leaderboard.kpis.blockedFraud],
              ].map(([label, val]) => (
                <div key={String(label)} className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-2.5 text-center">
                  <p className="text-lg font-black tabular-nums text-[var(--theme-text)]">{val}</p>
                  <p className="text-[10px] font-semibold text-[var(--theme-text-secondary)]">{label}</p>
                </div>
              ))}
            </div>

            {trackedLink ? (
              <div className="mt-3 rounded-2xl border border-[#D9B977]/35 p-3.5" style={{ backgroundColor: '#0C1722', color: '#FFFFFF' }}>
                <p className="text-xs font-bold" style={{ color: '#D9B977' }}>Your Tracked Invite Link</p>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                  <select
                    value={utmSource}
                    onChange={(e) => setUtmSource(e.target.value)}
                    aria-label="Share channel"
                    className="min-h-10 rounded-xl border border-white/20 px-3 text-xs"
                    style={{ backgroundColor: '#132334', color: '#FFFFFF' }}
                  >
                    <option value="whatsapp">WhatsApp</option>
                    <option value="instagram">Instagram</option>
                    <option value="youtube">YouTube</option>
                    <option value="discord">Discord</option>
                  </select>
                  <input
                    readOnly
                    value={trackedLink}
                    aria-label="Your tracked referral URL"
                    className="min-h-10 flex-1 rounded-xl border border-white/20 px-3 font-mono text-[11px]"
                    style={{ backgroundColor: '#132334', color: '#E2E8F0' }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void copyToClipboard(trackedLink).then((ok) =>
                        ok
                          ? setNotice('Tracked referral link copied!')
                          : setError('Could not copy automatically.'),
                      );
                    }}
                    className="min-h-10 rounded-xl px-4 text-xs font-extrabold"
                    style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
                  >
                    Copy
                  </button>
                </div>
              </div>
            ) : null}

            <div className="mt-3 overflow-x-auto">
              {refTab === 'PLAYERS' ? (
                leaderboard.players.length ? (
                  <table className="w-full min-w-[300px] text-left text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-[var(--theme-border)] text-[var(--theme-text-secondary)]">
                        <th className="py-2 pr-2">#</th>
                        <th className="py-2 pr-2">Player</th>
                        <th className="py-2 px-1 text-right">Verified</th>
                        <th className="py-2 pl-1 text-right">Pending</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaderboard.players.map((row) => (
                        <tr key={row.playerCode} className="border-b border-[var(--theme-border)]/50 last:border-0">
                          <td className="py-2 font-black">{row.rank}</td>
                          <td className="py-2 pr-2 font-semibold text-[var(--theme-text)] [overflow-wrap:anywhere]">
                            {row.displayName}{' '}
                            <span className="font-mono text-[10px] text-[var(--theme-text-secondary)]">{row.playerCode}</span>
                          </td>
                          <td className="py-2 px-1 text-right font-black text-emerald-700 dark:text-emerald-300">{row.verified}</td>
                          <td className="py-2 pl-1 text-right">{row.pending}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="py-6 text-center text-sm text-[var(--theme-text-secondary)]">No referrals recorded yet.</p>
                )
              ) : leaderboard.creators.length ? (
                <table className="w-full text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-[var(--theme-border)] text-[var(--theme-text-secondary)]">
                      <th className="py-2">#</th>
                      <th className="py-2">Source</th>
                      <th className="py-2 text-right">Signups</th>
                      <th className="py-2 text-right">Verified</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.creators.map((row) => (
                      <tr key={`${row.source}-${row.campaign}`} className="border-b border-[var(--theme-border)]/50 last:border-0">
                        <td className="py-2 font-black">{row.rank}</td>
                        <td className="py-2 font-bold uppercase">{row.source}</td>
                        <td className="py-2 text-right">{row.signups}</td>
                        <td className="py-2 text-right font-black text-emerald-700 dark:text-emerald-300">{row.verified}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="py-6 text-center text-sm text-[var(--theme-text-secondary)]">No creator UTM signups yet.</p>
              )}
            </div>
          </section>
        ) : null}

        {campaign.sponsor.enabled && campaign.sponsor.name ? (
          <footer className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] px-4 py-3 text-center text-xs text-[var(--theme-text-secondary)]">
            Powered by{' '}
            {campaign.sponsor.url ? (
              <a href={campaign.sponsor.url} target="_blank" rel="noopener noreferrer" className="font-bold text-[var(--theme-text)] underline">
                {campaign.sponsor.name}
              </a>
            ) : (
              <strong className="text-[var(--theme-text)]">{campaign.sponsor.name}</strong>
            )}
          </footer>
        ) : null}
      </div>

      {cardData ? <EventCupCardModal card={cardData} onClose={() => setCardData(null)} /> : null}
      {joinedWhatsappModal ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="joined-wa-title"
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            className="w-full max-w-sm rounded-[24px] border border-[#D9B977]/55 p-5 shadow-2xl"
            style={{
              background: 'linear-gradient(165deg, #0C1722 0%, #070C12 100%)',
              color: '#F3F6F5',
            }}
          >
            <p
              className="text-[10px] font-extrabold uppercase tracking-[0.16em]"
              style={{ color: '#6EE7B7' }}
            >
              Confirmed Entry
            </p>
            <h2
              id="joined-wa-title"
              className="mt-1 text-2xl font-black tracking-tight"
              style={{ color: '#FFFFFF' }}
            >
              Slot #{joinedWhatsappModal.slotNumber ?? '—'} Confirmed!
            </h2>
            <p className="mt-2 text-xs leading-relaxed" style={{ color: '#CBD5E1' }}>
              Tap below to join the official WhatsApp group for match schedules, opponent pings, and live updates.
            </p>
            <p
              className="mt-2.5 rounded-xl border border-[#D9B977]/35 px-3 py-2 text-[11px] font-semibold"
              style={{ backgroundColor: 'rgba(217,185,119,0.1)', color: '#F0D38F' }}
            >
              Only for confirmed players — don&apos;t forward outside.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <a
                href={joinedWhatsappModal.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setJoinedWhatsappModal(null)}
                className="flex min-h-11 w-full items-center justify-center rounded-xl px-4 text-sm font-extrabold shadow-md"
                style={{
                  background: 'linear-gradient(135deg, #34D399 0%, #10B981 100%)',
                  color: '#052E16',
                }}
              >
                {joinedWhatsappModal.url.includes('/channel/')
                  ? 'Open WhatsApp Channel ↗'
                  : 'Join WhatsApp Group ↗'}
              </a>
              <button
                type="button"
                onClick={() => setJoinedWhatsappModal(null)}
                className="min-h-11 w-full rounded-xl border border-white/20 text-xs font-bold"
                style={{ color: '#CBD5E1' }}
              >
                I&apos;ll join later
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}

export default function EventCupPage() {
  return (
    <Suspense fallback={<FcLoadingScreen label="Loading Official Event Cup…" />}>
      <EventCupHubInner />
    </Suspense>
  );
}
