'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AppShell } from '@/components/app/app-shell';
import { BackHeader } from '@/components/app/back-header';
import { EventCupCardModal } from '@/components/event-cup/event-cup-card-modal';
import {
  formatIstShort,
  formatRemaining,
  resolveEventTheme,
  type EventCampaignSummary,
} from '@/components/event-cup/event-cup-theme';
import { FcEmptyState, FcErrorState, FcLoadingScreen } from '@/components/fc/fc-ui';
import { authenticatedRequest, getCurrentUser, type CurrentUser } from '@/lib/auth-client';
import { apiRequest } from '@/lib/api';
import type { EventCupCardData, EventCupCardKind } from '@/lib/event-cup-cards';

interface HubPayload {
  campaign: EventCampaignSummary;
  registrationClosed?: boolean;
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

function EventCupHubInner() {
  const params = useSearchParams();
  const slugParam = params.get('slug') ?? '';

  const [user, setUser] = useState<CurrentUser | null>(null);
  const [hub, setHub] = useState<HubPayload | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [uidInput, setUidInput] = useState('');
  const [refTab, setRefTab] = useState<'PLAYERS' | 'CREATORS'>('PLAYERS');
  const [utmSource, setUtmSource] = useState('whatsapp');
  const [cardData, setCardData] = useState<EventCupCardData | null>(null);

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

      const [hubRes, lbRes] = await Promise.all([
        current
          ? authenticatedRequest<{ data: HubPayload }>(
              `/event-cup/campaigns/${encodeURIComponent(targetSlug)}/me`,
              { signal },
            )
          : apiRequest<{ data: HubPayload }>(
              `/event-cup/campaigns/${encodeURIComponent(targetSlug)}`,
              { signal },
            ),
        apiRequest<{ data: LeaderboardPayload }>(
          `/event-cup/campaigns/${encodeURIComponent(targetSlug)}/leaderboard`,
          { signal },
        ).catch(() => null),
      ]);
      if (signal?.aborted) return;
      setHub(hubRes.data);
      setLeaderboard(lbRes?.data ?? null);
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
      const idempotencyKey = `web-${campaign.id}-${user?.id ?? 'anon'}-${Date.now().toString(36)}`;
      const res = await authenticatedRequest<{
        data: { entry: { status: string; slotNumber: number | null; waitlistOrder: number | null } };
      }>(`/event-cup/campaigns/${encodeURIComponent(campaign.slug)}/register`, {
        method: 'POST',
        body: JSON.stringify({
          ...(uidInput.trim() ? { gameUid: uidInput.trim() } : {}),
          idempotencyKey,
        }),
      });
      setNotice(
        res.data.entry.status === 'CONFIRMED'
          ? `Slot #${res.data.entry.slotNumber} confirmed! Download your Entry Pass below.`
          : `Cup is full — you are Waitlist #${res.data.entry.waitlistOrder}. You will auto-promote if a slot opens.`,
      );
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
          ...(claimKind === 'WALKOVER' && claimScreenshot.trim()
            ? { screenshotUrl: claimScreenshot.trim() }
            : {}),
        }),
      });
      setNotice(
        claimKind === 'WALKOVER'
          ? 'Walkover claim submitted for Super Admin review.'
          : 'Extension request submitted for Super Admin review.',
      );
      setClaimMatchId(null);
      setClaimReason('');
      setClaimScreenshot('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit request.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcLoadingScreen label="Loading Monthly Event Cup…" embedded />
      </AppShell>
    );
  }

  if (!campaign) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <div className="mx-auto max-w-3xl space-y-5">
          <BackHeader backHref="/dashboard" backLabel="Home" eyebrow="FC ARENA" title="Monthly Event Cup" />
          {error ? <FcErrorState message={error} onRetry={() => void loadAll()} /> : (
            <FcEmptyState
              title="Next Event Cup Coming Soon"
              description="No active Monthly Event Cup is open right now. Check back soon or explore community cups."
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
  const isOpen = campaign.status === 'OPEN' && !hub?.registrationClosed;
  const isDrawing = campaign.status === 'OPEN' && Boolean(hub?.registrationClosed);
  const isLive = campaign.status === 'LIVE';
  const isDone = campaign.status === 'COMPLETED';
  const activeStageKey = isOpen || isDrawing ? 'REG' : isLive ? 'GROUPS' : 'FINAL';

  return (
    <AppShell currentUser={user ?? undefined}>
      <div className="mx-auto max-w-4xl space-y-5 pb-10">
        <BackHeader
          backHref="/events"
          backLabel="Events"
          eyebrow="Free Community Tournament"
          title={campaign.name}
          subtitle={`${campaign.editionLabel} · Free entry · 100% Web/API controlled`}
          action={
            user?.role === 'SUPER_ADMIN' ? (
              <Link
                href="/admin/event-cup"
                className="inline-flex min-h-11 items-center rounded-xl border border-[#D9B977]/50 bg-[#0C1722] px-4 text-xs font-bold text-[#D9B977]"
              >
                Admin Control →
              </Link>
            ) : undefined
          }
        />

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

        {/* Featured Obsidian Matchday Hero */}
        <section
          className="relative overflow-hidden rounded-[20px] border border-[#D9B977]/35 p-5 shadow-xl sm:p-7"
          style={{
            background: `radial-gradient(circle at 86% 14%, ${theme.glow}, transparent 48%), linear-gradient(155deg, ${theme.bg1} 0%, ${theme.bg2} 62%, #070C12 100%)`,
            color: '#F3F6F5',
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.1em] text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
                  {isOpen
                    ? campaign.isFull
                      ? 'FULL · WAITLIST OPEN'
                      : 'REGISTRATIONS OPEN'
                    : isDrawing
                      ? 'REG CLOSED · DRAW IN PROGRESS'
                      : isLive
                        ? 'GROUP / KO LIVE'
                        : 'COMPLETED · PROOF VERIFIED'}
                </span>
                <span className="rounded-full border border-[#D9B977]/40 bg-[#D9B977]/12 px-2.5 py-1 text-[11px] font-bold text-[#D9B977]">
                  FREE ENTRY
                </span>
              </div>
              <h2 className="text-2xl font-black leading-tight [overflow-wrap:anywhere] sm:text-3xl" style={{ color: '#FFFFFF' }}>
                {campaign.name}
              </h2>
              <p className="max-w-xl text-xs leading-relaxed sm:text-sm" style={{ color: '#CBD5E1' }}>
                4-player groups · Min. 3 real matches each · Daily 24h window ({campaign.windowStartHourIst}:00 AM IST) · Verified OCR results.
              </p>
            </div>
          </div>

          {/* Live Slot Progress Bar */}
          <div className="mt-5 rounded-2xl border border-white/12 bg-white/6 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <span className="font-semibold text-[#E2E8F0]">
                {isLive
                  ? `Matches Verified: ${hub?.progress.matchesVerified ?? 0} · Pending: ${hub?.progress.matchesPending ?? 0}`
                  : isDone
                    ? `Final Participants: ${campaign.slotsFilled}`
                    : 'Player Slots Filled'}
              </span>
              <span className="font-black tabular-nums text-[#D9B977]">
                {campaign.slotsFilled} / {campaign.slotCap}
                {isOpen
                  ? campaign.isFull
                    ? ` · Waitlist ${campaign.waitlistCount}`
                    : ` · ${campaign.slotsLeft} left`
                  : ''}
              </span>
            </div>
            <div className="mt-2.5 h-3 w-full overflow-hidden rounded-full bg-white/12">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${pct}%`,
                  background: `linear-gradient(90deg, ${theme.accent}, ${theme.gold})`,
                }}
              />
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#B9C7D5]">
              <span>
                {isOpen
                  ? `Closes: ${formatIstShort(campaign.registrationDeadlineAt)}`
                  : `Current 24h Window: ${formatRemaining(campaign.currentWindow.msRemaining)}`}
              </span>
              <span className="tabular-nums">
                {Math.max(1, Math.ceil(campaign.slotCap / 4))} Groups · Solo
              </span>
            </div>
          </div>

          {/* User Entry State + Actions */}
          <div className="mt-4 space-y-3">
            {hub?.myEntry && ['CONFIRMED', 'WAITLISTED'].includes(hub.myEntry.status) ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-4 py-3 text-sm">
                <div>
                  <p className="font-bold text-emerald-200">
                    {hub.myEntry.status === 'CONFIRMED'
                      ? `Confirmed · Slot #${hub.myEntry.slotNumber ?? '—'}${hub.myEntry.groupName ? ` · ${hub.myEntry.groupName}` : ''}`
                      : `Waitlist #${hub.myEntry.waitlistOrder ?? '—'} (auto-promotes FIFO)`}
                  </p>
                  <p className="text-xs text-[#CBD5E1]">
                    Game UID: <span className="font-mono">{hub.myEntry.maskedGameUid || '••••'}</span>
                    {hub.myEntry.noShowCount > 0 ? ` · No-shows: ${hub.myEntry.noShowCount}/2` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void openShareCard(isLive ? 'SEMI_FINAL' : 'ENTRY_PASS')}
                    className="min-h-11 rounded-xl bg-[#D9B977] px-4 text-xs font-bold text-[#0C1722]"
                  >
                    Share 4:5 PNG
                  </button>
                  {isOpen ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleWithdraw()}
                      className="min-h-11 rounded-xl border border-white/30 px-3 text-xs font-semibold hover:bg-white/10"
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
                      placeholder="Enter FC Mobile Game UID (duplicate guard)"
                      className="min-h-11 flex-1 rounded-xl border border-white/20 bg-black/35 px-3.5 text-sm text-white placeholder:text-[#9FB1C2]"
                    />
                  ) : null}
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-11 flex-1 rounded-xl bg-[#D9B977] px-5 text-sm font-bold text-[#0C1722] transition hover:bg-[#E7CC92] disabled:opacity-50"
                  >
                    {busy
                      ? 'Securing slot…'
                      : campaign.isFull
                        ? 'Join Free Waitlist (FIFO)'
                        : 'Register Free Slot'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void openShareCard('ENTRY_PASS')}
                    className="min-h-11 rounded-xl border border-white/25 px-4 text-sm font-semibold text-white hover:bg-white/10"
                  >
                    Preview Pass
                  </button>
                </form>
              ) : (
                <Link
                  href="/register"
                  className="flex min-h-11 w-full items-center justify-center rounded-xl bg-[#D9B977] px-5 text-sm font-bold text-[#0C1722]"
                >
                  Sign Up Free to Claim a Slot →
                </Link>
              )
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Link
                href={campaign.watchUrl}
                className="inline-flex min-h-11 items-center rounded-xl border border-white/30 bg-white/10 px-4 text-xs font-bold hover:bg-white/20"
                style={{ color: '#FFFFFF' }}
              >
                Watch Center →
              </Link>
              {isDone ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void openShareCard('CHAMPION')}
                  className="min-h-11 rounded-xl bg-[#D9B977] px-4 text-xs font-bold text-[#0C1722]"
                >
                  Champion Proof Card
                </button>
              ) : null}
              <button
                type="button"
                disabled={busy || hub?.alertOptedIn}
                onClick={() => void handleOptInAlert()}
                className="min-h-11 rounded-xl border border-[#D9B977]/45 px-4 text-xs font-bold text-[#D9B977] hover:bg-[#D9B977]/12 disabled:opacity-65"
              >
                {hub?.alertOptedIn ? '✓ Next Cup Alerts On' : 'Notify Next Event Cup'}
              </button>
            </div>
          </div>

          <p className="mt-3 text-[11px] leading-snug" style={{ color: '#B9C7D5' }}>
            {campaign.disclaimerText}
          </p>
        </section>

        {/* Winner Prize Delivery Proof (Completed State) */}
        {campaign.proof ? (
          <section className="rounded-[20px] border border-emerald-500/35 bg-white p-5 dark:bg-[#141E2A]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700 dark:text-emerald-300">
                  ✓ Prize Delivery Proof Verified
                </p>
                <h3 className="mt-1 text-xl font-black text-[#14222E] dark:text-[#F3F6F5] [overflow-wrap:anywhere]">
                  {campaign.proof.winnerName}
                  {campaign.proof.finalScoreLabel ? ` · ${campaign.proof.finalScoreLabel}` : ''}
                </h3>
              </div>
              <span className="rounded-xl border border-[#D9B977]/45 bg-[#0C1722] px-3 py-2 font-mono text-xs font-bold text-[#D9B977]">
                REF: {campaign.proof.prizeRefId}
              </span>
            </div>
            <p className="mt-2 text-xs text-[#536372] dark:text-[#B9C7D5]">
              Delivered: {formatIstShort(campaign.proof.prizeDeliveredAt)}
              {campaign.proof.proofNote ? ` · ${campaign.proof.proofNote}` : ''}
            </p>
          </section>
        ) : null}

        {/* Prize Pool Breakdown + Safety Notice */}
        <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-black text-[var(--theme-text)]">Prize Pool &amp; Rules</h3>
            <span className="rounded-full bg-[#F7EDD5] px-3 py-1 text-xs font-bold text-[#8A631F] dark:bg-[#D9B977]/15 dark:text-[#D9B977]">
              100% Free Entry
            </span>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
            <div className="rounded-2xl border border-[#D9B977]/45 bg-[#0C1722] p-4 text-center" style={{ color: '#FFFFFF' }}>
              <p className="text-xs font-bold uppercase tracking-wider" style={{ color: '#D9B977' }}>1st Champion</p>
              <p className="mt-1.5 text-sm font-bold [overflow-wrap:anywhere]" style={{ color: '#FFFFFF' }}>{campaign.prizes.first}</p>
            </div>
            <div className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4 text-center">
              <p className="text-xs font-bold uppercase tracking-wider text-[#8A631F] dark:text-[#D9B977]">2nd Runner-Up</p>
              <p className="mt-1.5 text-sm font-bold text-[var(--theme-text)] [overflow-wrap:anywhere]">{campaign.prizes.second}</p>
            </div>
            <div className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4 text-center">
              <p className="text-xs font-bold uppercase tracking-wider text-[#8A631F] dark:text-[#D9B977]">Top Referrer</p>
              <p className="mt-1.5 text-sm font-bold text-[var(--theme-text)] [overflow-wrap:anywhere]">{campaign.prizes.topReferrer}</p>
            </div>
          </div>
          <p className="mt-3 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-200">
            🛡 {campaign.safetyNotice}
          </p>
          <p className="mt-2 text-xs text-[var(--theme-text-secondary)]">
            24h Match Rule: Every match runs on a flexible 24-hour window ({campaign.windowStartHourIst}:00 AM IST → next day {campaign.windowStartHourIst}:00 AM IST). Coordinate inside Match Chat, tap Ready &amp; wait {campaign.graceMinutes}m if opponent agreed on a time. 2 no-shows = auto-DQ. Walkover wins do not count for referrals.
          </p>
        </section>

        {/* 4-Stage Timeline */}
        <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
          <h3 className="text-lg font-black text-[var(--theme-text)]">Stage Timeline</h3>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {campaign.timeline.map((stage) => {
              const active = stage.key === activeStageKey;
              return (
                <div
                  key={stage.key}
                  className={`rounded-2xl border p-3.5 ${
                    active
                      ? 'border-[#D9B977] bg-[#0C1722]'
                      : 'border-[var(--theme-border)] bg-[var(--theme-elevated)] text-[var(--theme-text)]'
                  }`}
                  style={active ? { color: '#F3F6F5' } : undefined}
                >
                  <p
                    className={`text-[11px] font-bold uppercase tracking-wider ${active ? '' : 'text-[#8A631F] dark:text-[#D9B977]'}`}
                    style={active ? { color: '#D9B977' } : undefined}
                  >
                    {stage.window}
                  </p>
                  <p className="mt-1 text-sm font-bold" style={active ? { color: '#FFFFFF' } : undefined}>{stage.label}</p>
                  <p
                    className={`mt-1 text-xs leading-snug ${active ? '' : 'text-[var(--theme-text-secondary)]'}`}
                    style={active ? { color: '#CBD5E1' } : undefined}
                  >
                    {stage.detail}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* My Event Cup Matches + Walkover / Extension Claim */}
        {hub?.myMatches.length ? (
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
            <h3 className="text-lg font-black text-[var(--theme-text)]">My Event Matches</h3>
            <div className="mt-3 space-y-2.5">
              {hub.myMatches.map((m) => (
                <div key={m.matchId} className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#8A631F] dark:text-[#D9B977]">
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
                        className="inline-flex min-h-11 items-center rounded-xl bg-[#0C1722] px-3.5 text-xs font-bold text-[#D9B977]"
                      >
                        Open Match Room
                      </Link>
                      {m.status !== 'COMPLETED' && m.status !== 'CANCELLED' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setClaimMatchId(m.matchId);
                              setClaimKind('WALKOVER');
                            }}
                            className="min-h-11 rounded-xl border border-[var(--theme-border)] px-3 text-xs font-semibold text-[var(--theme-text)]"
                          >
                            No-Show Claim
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setClaimMatchId(m.matchId);
                              setClaimKind('EXTENSION');
                            }}
                            className="min-h-11 rounded-xl border border-[var(--theme-border)] px-3 text-xs font-semibold text-[var(--theme-text)]"
                          >
                            +6h Request
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {claimMatchId ? (
              <form onSubmit={(e) => void submitMatchClaim(e)} className="mt-4 space-y-3 rounded-2xl border border-[#D9B977]/45 bg-[#0C1722] p-4 text-white">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-[#D9B977]">
                    {claimKind === 'WALKOVER' ? 'Submit No-Show Walkover Claim' : 'Request One-Time Extension'}
                  </h4>
                  <button type="button" onClick={() => setClaimMatchId(null)} className="min-h-9 px-2 text-xs text-[#CBD5E1]">
                    Cancel
                  </button>
                </div>
                <p className="text-xs text-[#CBD5E1]">
                  {claimKind === 'WALKOVER'
                    ? `Requires proof that you contacted your opponent (Match Chat ping, time proposal, or I'm Ready) at least ${campaign.graceMinutes} mins earlier.`
                    : `Allowed up to ${campaign.maxExtensionsPerPlayer} extension(s) per Event Cup for genuine issues.`}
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
                  className="min-h-11 rounded-xl bg-[#D9B977] px-4 text-sm font-bold text-[#0C1722] disabled:opacity-50"
                >
                  Submit for Admin Review
                </button>
              </form>
            ) : null}
          </section>
        ) : null}

        {/* Registered Players Slot Board (Privacy-safe: zero PII / zero UID) */}
        {hub?.participants?.length ? (
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-black text-[var(--theme-text)]">
                  Confirmed Players ({hub.participants.length} / {campaign.slotCap})
                </h3>
                <p className="text-xs text-[var(--theme-text-secondary)]">
                  Verified slot numbers assigned atomically. No emails, phone numbers, or Game UIDs are shown publicly.
                </p>
              </div>
              <input
                value={playerQuery}
                onChange={(e) => setPlayerQuery(e.target.value)}
                placeholder="Find player / code / slot…"
                className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm sm:w-56"
              />
            </div>
            {(() => {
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
                        className="flex min-w-0 items-center gap-2.5 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-3 py-2.5"
                      >
                        <span className="inline-flex h-8 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0C1722] text-xs font-black tabular-nums text-[#D9B977]">
                          #{p.slotNumber}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[var(--theme-text)]">
                            {p.displayName} {p.isVerified ? '✓' : ''}
                          </p>
                          <p className="truncate font-mono text-[11px] text-[var(--theme-text-secondary)]">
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
            })()}
          </section>
        ) : null}

        {/* Group Snapshot */}
        {hub?.groups.length ? (
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-black text-[var(--theme-text)]">
                Groups Snapshot ({hub.groups.length})
              </h3>
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <input
                  value={groupQuery}
                  onChange={(e) => setGroupQuery(e.target.value)}
                  placeholder="Find group or player…"
                  className="theme-input min-h-10 flex-1 rounded-xl border px-3 text-xs sm:w-48"
                />
                <Link href={campaign.watchUrl} className="whitespace-nowrap text-xs font-bold text-[var(--theme-primary)]">
                  Full Live Table →
                </Link>
              </div>
            </div>
            {(() => {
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
                        <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#8A631F] dark:text-[#D9B977]">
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
            })()}
          </section>
        ) : null}

        {/* Phase 2: Verified Referral & Creator UTM Leaderboard */}
        {leaderboard ? (
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8A631F] dark:text-[#D9B977]">
                  Anti-Fraud Verified Growth
                </p>
                <h3 className="text-lg font-black text-[var(--theme-text)]">Referral &amp; Creator Leaderboard</h3>
              </div>
              <div className="flex rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-1">
                {(['PLAYERS', 'CREATORS'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setRefTab(t)}
                    className={`min-h-10 rounded-lg px-3 text-xs font-bold transition ${
                      refTab === t
                        ? 'bg-[#0C1722] text-[#D9B977]'
                        : 'text-[var(--theme-text-secondary)]'
                    }`}
                  >
                    {t === 'PLAYERS' ? 'Players' : 'Creators (UTM)'}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {[
                ['Event Signups', leaderboard.kpis.eventSignups],
                ['Verified Active', leaderboard.kpis.verifiedActive],
                ['Pending 1 Match', leaderboard.kpis.pendingOneMatch],
                ['Blocked Fraud', leaderboard.kpis.blockedFraud],
              ].map(([label, val]) => (
                <div key={String(label)} className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3 text-center">
                  <p className="text-xl font-black tabular-nums text-[var(--theme-text)]">{val}</p>
                  <p className="mt-0.5 text-[11px] font-semibold text-[var(--theme-text-secondary)]">{label}</p>
                </div>
              ))}
            </div>

            {trackedLink ? (
              <div className="mt-4 rounded-2xl border border-[#D9B977]/30 bg-[#0C1722] p-4" style={{ color: '#FFFFFF' }}>
                <p className="text-xs font-bold" style={{ color: '#D9B977' }}>Tracked Referral Link Builder</p>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                  <select
                    value={utmSource}
                    onChange={(e) => setUtmSource(e.target.value)}
                    aria-label="Share channel"
                    className="min-h-11 rounded-xl border border-white/20 px-3 text-sm"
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
                    className="min-h-11 flex-1 rounded-xl border border-white/20 px-3 font-mono text-xs"
                    style={{ backgroundColor: '#132334', color: '#E2E8F0' }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(trackedLink).then(() => setNotice('Tracked referral link copied!'));
                    }}
                    className="min-h-11 rounded-xl bg-[#D9B977] px-4 text-xs font-bold"
                    style={{ color: '#0C1722' }}
                  >
                    Copy Link
                  </button>
                </div>
                <p className="mt-2 text-[11px]" style={{ color: '#B9C7D5' }}>
                  Invites stay Pending until the friend completes ≥1 real verified match (walkovers &amp; duplicate UIDs excluded).
                </p>
              </div>
            ) : null}

            <div className="mt-4 overflow-x-auto">
              {refTab === 'PLAYERS' ? (
                leaderboard.players.length ? (
                  <table className="w-full min-w-[340px] text-left text-xs tabular-nums sm:text-sm">
                    <thead>
                      <tr className="border-b border-[var(--theme-border)] text-[var(--theme-text-secondary)]">
                        <th className="py-2 pr-2 whitespace-nowrap">#</th>
                        <th className="py-2 pr-3">Player</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">Verified</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">Pending</th>
                        <th className="py-2 pl-2 text-right whitespace-nowrap">Flagged</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaderboard.players.map((row) => (
                        <tr key={row.playerCode} className="border-b border-[var(--theme-border)]/50 last:border-0">
                          <td className="py-2 font-black">{row.rank}</td>
                          <td className="py-2 font-semibold text-[var(--theme-text)] [overflow-wrap:anywhere]">
                            {row.displayName}{' '}
                            <span className="font-mono text-[11px] text-[var(--theme-text-secondary)]">
                              {row.playerCode}
                            </span>
                          </td>
                          <td className="py-2 text-right font-black text-emerald-700 dark:text-emerald-300">{row.verified}</td>
                          <td className="py-2 text-right">{row.pending}</td>
                          <td className="py-2 text-right text-rose-600 dark:text-rose-300">{row.flagged}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="py-6 text-center text-sm text-[var(--theme-text-secondary)]">
                    No referrals recorded yet. Share your link above to climb the board!
                  </p>
                )
              ) : leaderboard.creators.length ? (
                <table className="w-full text-left text-xs tabular-nums sm:text-sm">
                  <thead>
                    <tr className="border-b border-[var(--theme-border)] text-[var(--theme-text-secondary)]">
                      <th className="py-2">#</th>
                      <th className="py-2">Source</th>
                      <th className="py-2">Campaign</th>
                      <th className="py-2 text-right">Signups</th>
                      <th className="py-2 text-right">Verified</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.creators.map((row) => (
                      <tr key={`${row.source}-${row.campaign}`} className="border-b border-[var(--theme-border)]/50 last:border-0">
                        <td className="py-2 font-black">{row.rank}</td>
                        <td className="py-2 font-bold uppercase">{row.source}</td>
                        <td className="py-2 text-[var(--theme-text-secondary)]">{row.campaign}</td>
                        <td className="py-2 text-right">{row.signups}</td>
                        <td className="py-2 text-right font-black text-emerald-700 dark:text-emerald-300">{row.verified}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="py-6 text-center text-sm text-[var(--theme-text-secondary)]">
                  No creator UTM signups yet.
                </p>
              )}
            </div>
          </section>
        ) : null}

        {/* Optional Future-Ready Sponsor Footer (disabled by default) */}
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
    </AppShell>
  );
}

export default function EventCupPage() {
  return (
    <Suspense fallback={<FcLoadingScreen label="Loading Monthly Event Cup…" />}>
      <EventCupHubInner />
    </Suspense>
  );
}
