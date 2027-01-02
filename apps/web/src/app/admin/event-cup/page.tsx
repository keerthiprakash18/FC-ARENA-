'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AppShell } from '@/components/app/app-shell';
import {
  buildEventShareMessage,
  formatIstShort,
  fromIstDateTimeLocal,
  getEventCupShareUrl,
  toIstDateTimeLocal,
  type EventCampaignSummary,
  type EventCupThemeKey,
} from '@/components/event-cup/event-cup-theme';
import { confirmAction } from '@/components/fc/confirmation-provider';
import { FcEmptyState, FcErrorState, FcLoadingScreen } from '@/components/fc/fc-ui';
import { authenticatedRequest, getCurrentUser, type CurrentUser } from '@/lib/auth-client';
import { copyToClipboard } from '@/lib/clipboard';
import { safeHttpUrl } from '@/lib/safe-url';
import { validateWhatsappGroupUrlInput } from '@/lib/whatsapp-group-url';

interface WalkoverClaimRow {
  id: string;
  matchId: string;
  kind: 'WALKOVER' | 'EXTENSION';
  status: string;
  reason: string;
  screenshotUrl: string | null;
  roundName: string;
  claimantName: string;
  claimantCode: string | null;
  claimantReadyAt: string | null;
  claimantChats: number;
  opponentName: string;
  opponentCode: string | null;
  opponentReadyAt: string | null;
  opponentChats: number;
  proposalsCount: number;
  createdAt: string;
}

interface EventRosterRow {
  id: string;
  userId: string;
  status: 'CONFIRMED' | 'WAITLISTED' | 'WITHDRAWN' | 'DISQUALIFIED';
  registrationStatus: string;
  slotNumber: number | null;
  waitlistOrder: number | null;
  displayName: string;
  playerCode: string | null;
  maskedGameUid: string | null;
  groupName: string | null;
  isVerified: boolean;
  noShowCount: number;
  extensionsUsed: number;
  joinedAt: string;
  promotedAt: string | null;
}

type StudioTab = 'ROSTER' | 'CLAIMS' | 'CREATE' | 'PROOF';

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--theme-text-secondary)]">
        {label}
      </span>
      {children}
      {hint ? <span className="block text-[10px] text-[var(--theme-text-secondary)]">{hint}</span> : null}
    </label>
  );
}

export default function AdminEventCupPage() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [campaigns, setCampaigns] = useState<EventCampaignSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [studioTab, setStudioTab] = useState<StudioTab>('ROSTER');
  const [claims, setClaims] = useState<WalkoverClaimRow[]>([]);
  const [roster, setRoster] = useState<EventRosterRow[]>([]);
  const [hostLeagues, setHostLeagues] = useState<
    Array<{
      id: string;
      name: string;
      code: string;
      maxMembers: number;
      memberCount: number;
      isGlobal: boolean;
      privateTournamentsCount?: number;
    }>
  >([]);
  const [selectedLeagueId, setSelectedLeagueId] = useState('');
  const [rosterFilter, setRosterFilter] = useState<'ALL' | 'CONFIRMED' | 'WAITLISTED' | 'DISQUALIFIED' | 'WITHDRAWN'>('ALL');
  const [rosterSearch, setRosterSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [claimsError, setClaimsError] = useState('');
  const [rosterError, setRosterError] = useState('');
  const [hostLeaguesError, setHostLeaguesError] = useState('');
  const selectedIdRef = useRef('');
  const rosterFilterRef = useRef<'ALL' | 'CONFIRMED' | 'WAITLISTED' | 'DISQUALIFIED' | 'WITHDRAWN'>('ALL');
  const lastHydratedIdRef = useRef('');
  selectedIdRef.current = selectedId;
  rosterFilterRef.current = rosterFilter;

  // Create form (owner picks format + ANY slot count 4..1024 — zero forced 64!)
  const [name, setName] = useState('');
  const [editionLabel, setEditionLabel] = useState('Season 1 · Solo');
  const [theme, setTheme] = useState<EventCupThemeKey>('TOTS');
  const [competitionFormat, setCompetitionFormat] = useState<'GROUP_STAGE_KNOCKOUT' | 'LEAGUE_ROUND_ROBIN' | 'DOUBLE_ROUND_ROBIN' | 'SINGLE_ELIMINATION' | 'UCL_CUP'>('GROUP_STAGE_KNOCKOUT');
  const [legType, setLegType] = useState<'SINGLE_LEG' | 'HOME_AWAY'>('SINGLE_LEG');
  const [slotCap, setSlotCap] = useState<string>('32');
  const [firstPrize, setFirstPrize] = useState('Star Pass');
  const [secondPrize, setSecondPrize] = useState('Google Play Code');
  const [topReferrerPrize, setTopReferrerPrize] = useState('Mini Code + Frame');
  const [windowStartHourIst, setWindowStartHourIst] = useState(7);
  const [createRegCloseIst, setCreateRegCloseIst] = useState('');
  const [createStartIst, setCreateStartIst] = useState('');
  const [createEndIst, setCreateEndIst] = useState('');
  const [editSlotCap, setEditSlotCap] = useState<string>('');
  const [editFormat, setEditFormat] = useState<string>('GROUP_STAGE_KNOCKOUT');
  const [editRegCloseIst, setEditRegCloseIst] = useState('');
  const [editStartIst, setEditStartIst] = useState('');
  const [editEndIst, setEditEndIst] = useState('');
  const [createWhatsappUrl, setCreateWhatsappUrl] = useState('');
  const [editWhatsappUrl, setEditWhatsappUrl] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  // Proof form
  const [winnerName, setWinnerName] = useState('');
  const [winnerCode, setWinnerCode] = useState('');
  const [finalScore, setFinalScore] = useState('');
  const [prizeRefId, setPrizeRefId] = useState('');

  // Broadcast form
  const [alertTitle, setAlertTitle] = useState('Next Event Cup is Live!');
  const [alertMessage, setAlertMessage] = useState('Claim your free solo slot before brackets lock.');
  const [alertAudience, setAlertAudience] = useState<'ALL_OPT_IN' | 'REGISTERED_ONLY' | 'ALL_ACTIVE'>('ALL_OPT_IN');

  const loadClaims = useCallback(async (campaignId: string) => {
    try {
      const res = await authenticatedRequest<{ data: { claims: WalkoverClaimRow[] } }>(
        `/admin/event-cup/${encodeURIComponent(campaignId)}/walkover-claims`,
      );
      setClaims(res.data.claims ?? []);
      setClaimsError('');
    } catch (err) {
      setClaimsError(err instanceof Error ? err.message : 'Unable to load walkover claims.');
    }
  }, []);

  const loadRoster = useCallback(async (campaignId: string, status = 'ALL') => {
    try {
      const qs = status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : '';
      const res = await authenticatedRequest<{ data: { entries: EventRosterRow[] } }>(
        `/admin/event-cup/${encodeURIComponent(campaignId)}/entries${qs}`,
      );
      setRoster(res.data.entries ?? []);
      setRosterError('');
    } catch (err) {
      setRosterError(err instanceof Error ? err.message : 'Unable to load player roster.');
    }
  }, []);

  const hydrateEditFields = useCallback((cur: EventCampaignSummary) => {
    setEditSlotCap(String(cur.slotCap));
    setEditFormat(cur.competitionFormat || 'GROUP_STAGE_KNOCKOUT');
    setEditRegCloseIst(toIstDateTimeLocal(cur.registrationDeadlineAt));
    setEditStartIst(toIstDateTimeLocal(cur.startAt));
    setEditEndIst(toIstDateTimeLocal(cur.endAt));
    setEditWhatsappUrl(cur.whatsappGroupUrl ?? '');
    lastHydratedIdRef.current = cur.id;
  }, []);

  const loadAll = useCallback(
    async (preferredId?: string, options?: { silent?: boolean; hydrate?: boolean }) => {
      const silent = options?.silent ?? false;
      if (!silent) setLoading(true);
      setError('');
      try {
        const current = await getCurrentUser();
        setUser(current);
        if (current.role !== 'SUPER_ADMIN') {
          setError('Only FC ARENA owners (Super Admin) can access Event Cup Studio.');
          return;
        }
        const [res, leaguesSettled] = await Promise.all([
          authenticatedRequest<{ data: { campaigns: EventCampaignSummary[] } }>('/admin/event-cup'),
          authenticatedRequest<{
            data: {
              leagues: Array<{
                id: string;
                name: string;
                code: string;
                maxMembers: number;
                memberCount: number;
                isGlobal: boolean;
                privateTournamentsCount?: number;
              }>;
            };
          }>('/admin/event-cup/host-leagues')
            .then((r) => ({ ok: true as const, leagues: r.data.leagues ?? [] }))
            .catch((err) => ({
              ok: false as const,
              error: err instanceof Error ? err.message : 'Unable to load host leagues.',
            })),
        ]);
        if (leaguesSettled.ok) {
          setHostLeagues(leaguesSettled.leagues);
          setHostLeaguesError('');
          if (leaguesSettled.leagues.length > 0) {
            setSelectedLeagueId((prev) => prev || leaguesSettled.leagues[0].id);
          }
        } else {
          setHostLeaguesError(leaguesSettled.error);
        }
        const list = res.data.campaigns ?? [];
        setCampaigns(list);
        if (list.length === 0) {
          setSelectedId('');
          lastHydratedIdRef.current = '';
          setStudioTab('CREATE');
        } else {
          const targetId = preferredId ?? selectedIdRef.current;
          const cur = list.find((c) => c.id === targetId) ?? list[0];
          if (cur) {
            setSelectedId(cur.id);
            if (options?.hydrate || lastHydratedIdRef.current !== cur.id) {
              hydrateEditFields(cur);
            }
            await Promise.all([loadClaims(cur.id), loadRoster(cur.id, rosterFilterRef.current)]);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load Event Cup Studio.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [loadClaims, loadRoster, hydrateEditFields],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selected = campaigns.find((c) => c.id === selectedId) ?? null;

  async function createCampaign(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const parsedCap = Number(slotCap);
    if (!Number.isInteger(parsedCap) || parsedCap < 4 || parsedCap > 1024) {
      setError('Enter any valid Slot Cap between 4 and 1024.');
      setBusy(false);
      return;
    }
    const regCloseIso = fromIstDateTimeLocal(createRegCloseIst);
    const startIso = fromIstDateTimeLocal(createStartIst);
    const endIso = fromIstDateTimeLocal(createEndIst);
    if (regCloseIso && startIso && new Date(regCloseIso) > new Date(startIso)) {
      setError('Registration close date must be on or before Tournament Start Date.');
      setBusy(false);
      return;
    }
    if (startIso && endIso && new Date(endIso) < new Date(startIso)) {
      setError('End date must be on or after Tournament Start Date.');
      setBusy(false);
      return;
    }
    const waError = validateWhatsappGroupUrlInput(createWhatsappUrl);
    if (waError) {
      setError(waError);
      setBusy(false);
      return;
    }
    try {
      const createdRes = await authenticatedRequest<{ data: { campaign: EventCampaignSummary } }>('/admin/event-cup', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          editionLabel: editionLabel.trim(),
          theme,
          competitionFormat,
          legType: competitionFormat === 'DOUBLE_ROUND_ROBIN' ? 'HOME_AWAY' : legType,
          status: 'OPEN',
          slotCap: parsedCap,
          windowStartHourIst: Number(windowStartHourIst),
          ...(regCloseIso ? { registrationDeadlineAt: regCloseIso } : {}),
          ...(startIso ? { startAt: startIso } : {}),
          ...(endIso ? { endAt: endIso } : {}),
          ...(selectedLeagueId ? { leagueId: selectedLeagueId } : {}),
          ...(createWhatsappUrl.trim() ? { whatsappGroupUrl: createWhatsappUrl.trim() } : {}),
          firstPrize: firstPrize.trim(),
          secondPrize: secondPrize.trim(),
          topReferrerPrize: topReferrerPrize.trim(),
          popupEnabled: false,
        }),
      });
      const createdId = createdRes.data.campaign.id;
      setName('');
      setCreateRegCloseIst('');
      setCreateStartIst('');
      setCreateEndIst('');
      setCreateWhatsappUrl('');
      setSelectedId(createdId);
      setNotice('Event Cup created! Copy & share the invite link below, or toggle Show Popup when ready.');
      setStudioTab('ROSTER');
      await loadAll(createdId, { silent: true, hydrate: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create Event Cup.');
    } finally {
      setBusy(false);
    }
  }

  async function saveScheduleDates() {
    if (!selected) return;
    const regCloseIso = fromIstDateTimeLocal(editRegCloseIst);
    const startIso = fromIstDateTimeLocal(editStartIst);
    const endIso = fromIstDateTimeLocal(editEndIst);
    if (regCloseIso && startIso && new Date(regCloseIso) > new Date(startIso)) {
      setError('Registration close date must be on or before Tournament Start Date.');
      return;
    }
    if (startIso && endIso && new Date(endIso) < new Date(startIso)) {
      setError('End date must be on or after Tournament Start Date.');
      return;
    }
    await patchCampaign(
      {
        registrationDeadlineAt: regCloseIso,
        startAt: startIso,
        endAt: endIso,
      },
      'Schedule dates updated live! Players now see the new dates on popup, banner & share link.',
    );
  }

  async function handleDeleteCampaign() {
    if (!selected) return;
    const playerCount = selected.slotsFilled + selected.waitlistCount;
    if (playerCount > 0 && deleteConfirmText.trim().toUpperCase() !== 'DELETE') {
      setError('Type DELETE to confirm deleting an Event Cup with registered players.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await authenticatedRequest(`/admin/event-cup/${encodeURIComponent(selected.id)}`, {
        method: 'DELETE',
      });
      const removedName = selected.name;
      setDeleteModalOpen(false);
      setDeleteConfirmText('');
      setSelectedId('');
      lastHydratedIdRef.current = '';
      setNotice(`"${removedName}" deleted permanently. You can now create a fresh Event Cup.`);
      await loadAll(undefined, { silent: true, hydrate: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete Event Cup.');
    } finally {
      setBusy(false);
    }
  }

  function copyShare(text: string, label: string) {
    void copyToClipboard(text).then((ok) => {
      if (ok) {
        setCopiedLink(true);
        setNotice(label);
        window.setTimeout(() => setCopiedLink(false), 2000);
      } else {
        setError('Could not copy automatically. Please copy the link manually.');
      }
    });
  }

  async function patchCampaign(patch: Record<string, unknown>, msg: string, hydrate = false) {
    if (!selected) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await authenticatedRequest(`/admin/event-cup/${encodeURIComponent(selected.id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setNotice(msg);
      await loadAll(selected.id, { silent: true, hydrate });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  }

  async function closeRegistrationForDraw() {
    if (!selected) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await authenticatedRequest(`/admin/event-cup/${encodeURIComponent(selected.id)}/close-registration`, {
        method: 'POST',
      });
      setNotice('Registration closed! Open Manage Groups & Fixtures to run the draw.');
      await loadAll(selected.id, { silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close registration.');
    } finally {
      setBusy(false);
    }
  }

  async function removeRosterEntry(entry: EventRosterRow, status: 'WITHDRAWN' | 'DISQUALIFIED') {
    if (!selected) return;
    const confirmed = await confirmAction({
      title: `${status === 'DISQUALIFIED' ? 'Disqualify' : 'Remove'} ${entry.displayName}?`,
      description:
        entry.status === 'CONFIRMED' && selected.status === 'OPEN'
          ? 'Waitlist #1 will auto-promote FIFO.'
          : `This will mark ${entry.displayName} as ${status}.`,
      confirmLabel: status === 'DISQUALIFIED' ? 'Disqualify' : 'Remove player',
      destructive: status === 'DISQUALIFIED',
    });
    if (!confirmed) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await authenticatedRequest<{ data: { promotedUserId: string | null; freedSlot: number | null } }>(
        `/admin/event-cup/${encodeURIComponent(selected.id)}/entries/${encodeURIComponent(entry.id)}/remove`,
        {
          method: 'POST',
          body: JSON.stringify({ status }),
        },
      );
      setNotice(
        res.data.promotedUserId
          ? `${entry.displayName} marked ${status}. Waitlist #1 promoted to Slot #${res.data.freedSlot}!`
          : `${entry.displayName} marked ${status}.`,
      );
      await loadAll(selected.id, { silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update player entry.');
    } finally {
      setBusy(false);
    }
  }

  async function publishProof(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await authenticatedRequest(`/admin/event-cup/${encodeURIComponent(selected.id)}/proof`, {
        method: 'POST',
        body: JSON.stringify({
          winnerName: winnerName.trim(),
          winnerPlayerCode: winnerCode.trim() || undefined,
          finalScoreLabel: finalScore.trim() || undefined,
          prizeRefId: prizeRefId.trim(),
        }),
      });
      setNotice('Champion Proof published & Event Cup marked Completed.');
      setPrizeRefId('');
      await loadAll(selected.id, { silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish proof.');
    } finally {
      setBusy(false);
    }
  }

  async function sendBroadcast(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const audienceLabel =
      alertAudience === 'ALL_ACTIVE'
        ? 'ALL active FC ARENA users'
        : alertAudience === 'REGISTERED_ONLY'
          ? `registered players (${selected.slotsFilled + selected.waitlistCount})`
          : `opted-in players (${selected.alertOptInCount ?? 0})`;
    const ok = await confirmAction({
      title: alertAudience === 'ALL_ACTIVE' ? 'Send global broadcast alert?' : 'Send Event Cup alert?',
      description: `Send "${alertTitle.trim()}" to ${audienceLabel}? This cannot be undone.`,
      confirmLabel: alertAudience === 'ALL_ACTIVE' ? 'Send to All Users' : 'Send Alert',
      destructive: alertAudience === 'ALL_ACTIVE',
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await authenticatedRequest<{ data: { notifiedCount: number } }>(
        `/admin/event-cup/${encodeURIComponent(selected.id)}/notify`,
        {
          method: 'POST',
          body: JSON.stringify({ title: alertTitle.trim(), message: alertMessage.trim(), audience: alertAudience }),
        },
      );
      setNotice(`Sent alert to ${res.data.notifiedCount} player(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Broadcast failed.');
    } finally {
      setBusy(false);
    }
  }

  async function decideClaim(claimId: string, decision: 'AWARD_WALKOVER' | 'DOUBLE_FORFEIT' | 'EXTEND' | 'REJECT') {
    if (!selected) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await authenticatedRequest(
        `/admin/event-cup/${encodeURIComponent(selected.id)}/walkover-claims/${encodeURIComponent(claimId)}/decide`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, extensionHours: 6 }),
        },
      );
      setNotice(`Decision recorded: ${decision.replaceAll('_', ' ')}.`);
      await loadAll(selected.id, { silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcLoadingScreen label="Loading Event Cup Owner Studio…" embedded />
      </AppShell>
    );
  }

  if (user?.role !== 'SUPER_ADMIN') {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcErrorState message="Owner only (Super Admin). Ordinary players and league admins cannot manage Official Event Cups." />
      </AppShell>
    );
  }

  const pendingClaimsCount = claims.filter((c) => c.status === 'PENDING').length;
  const selectedCreateLeague = hostLeagues.find((lg) => lg.id === selectedLeagueId) ?? null;
  const selectedCampaignLeague = selected?.leagueId
    ? hostLeagues.find((lg) => lg.id === selected.leagueId) ?? null
    : null;

  return (
    <AppShell currentUser={user}>
      <div className="mx-auto max-w-5xl space-y-4 pb-12">
        {/* Owner Studio Hero */}
        <section
          className="relative overflow-hidden rounded-[22px] border border-[#D9B977]/45 p-5 shadow-xl"
          style={{ backgroundColor: '#070C12', color: '#FFFFFF' }}
        >
          <img
            src="/brand/event-cup-trophy-v1.webp"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-[80%_center] opacity-28"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{ background: 'linear-gradient(90deg, #070C12 0%, rgba(7,12,18,0.85) 58%, rgba(7,12,18,0.45) 100%)' }}
          />
          <div className="relative flex flex-wrap items-start justify-between gap-3">
            <div>
              <Link href="/event-cup" className="text-[11px] font-bold" style={{ color: '#D9B977' }}>
                ← Event Cup Hub
              </Link>
              <p className="mt-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em]" style={{ color: '#D9B977' }}>
                Super Admin Owner Studio
              </p>
              <h1 className="mt-0.5 text-2xl font-black tracking-tight" style={{ color: '#FFFFFF' }}>
                Event Cup Control
              </h1>
              <p className="mt-1 max-w-md text-xs" style={{ color: '#CBD5E1' }}>
                Only your Super Admin account can launch, control popup, draw groups, decide walkovers, and verify prizes.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                href="/admin/ballon"
                className="inline-flex min-h-10 items-center rounded-full border border-[#D9B977]/55 px-3.5 text-xs font-bold"
                style={{ backgroundColor: 'rgba(12,23,34,0.82)', color: '#F0D38F' }}
              >
                Ballon d&apos;Or Studio →
              </Link>
              {selected ? (
                <Link
                  href={`/tournaments/${encodeURIComponent(selected.tournamentId)}`}
                  className="inline-flex min-h-10 items-center rounded-full px-4 text-xs font-extrabold shadow-md"
                  style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
                >
                  Groups &amp; Fixtures →
                </Link>
              ) : null}
            </div>
          </div>
        </section>

        {error ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadAll(selectedId || undefined, { silent: Boolean(selected) })}
              className="min-h-9 rounded-lg border border-rose-400/45 px-3 text-xs font-bold"
            >
              Retry
            </button>
          </div>
        ) : null}
        {hostLeaguesError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
            <span>Host leagues failed to load: {hostLeaguesError}</span>
            <button
              type="button"
              onClick={() => void loadAll(selectedId || undefined, { silent: true })}
              className="min-h-9 rounded-lg border border-amber-500/45 px-3 text-xs font-bold"
            >
              Retry
            </button>
          </div>
        ) : null}
        {notice ? (
          <p role="status" className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200">{notice}</p>
        ) : null}

        {/* Campaign Switcher */}
        {campaigns.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {campaigns.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setSelectedId(c.id);
                  hydrateEditFields(c);
                  void Promise.all([loadClaims(c.id), loadRoster(c.id, rosterFilter)]);
                }}
                className={`min-h-10 rounded-full border px-4 text-xs font-bold transition ${
                  c.id === selectedId
                    ? ''
                    : 'border-[var(--theme-border)] bg-[var(--theme-surface)] text-[var(--theme-text)]'
                }`}
                style={
                  c.id === selectedId
                    ? { borderColor: '#D9B977', backgroundColor: '#0C1722', color: '#D9B977' }
                    : undefined
                }
              >
                {c.name} · {c.slotsFilled}/{c.slotCap} ({c.status})
              </button>
            ))}
          </div>
        ) : null}

        {/* Studio Tabs */}
        <nav className="grid grid-cols-4 gap-1 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-1.5">
          {([
            ['ROSTER', 'Roster'],
            ['CLAIMS', pendingClaimsCount ? `Claims (${pendingClaimsCount})` : 'Claims'],
            ['PROOF', 'Proof'],
            ['CREATE', '+ Create'],
          ] as Array<[StudioTab, string]>).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStudioTab(key)}
              className={`min-h-10 rounded-xl px-1.5 text-[11px] font-extrabold sm:text-xs ${
                studioTab === key ? '' : 'text-[var(--theme-text-secondary)]'
              }`}
              style={
                studioTab === key
                  ? { background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }
                  : undefined
              }
            >
              {label}
            </button>
          ))}
        </nav>

        {/* CREATE NEW TAB */}
        {studioTab === 'CREATE' ? (
          <form onSubmit={(e) => void createCampaign(e)} className="space-y-4">
            {/* Step 1: Basic Info */}
            <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8A631F] dark:text-[#D9B977]">Step 1 of 4</p>
              <h2 className="mt-0.5 text-base font-black text-[var(--theme-text)]">Event Name &amp; Theme</h2>
              <div className="mt-3 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Event Cup Name *">
                  <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Jan Star Pass Cup" className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                </Field>
                <Field label="Edition / Season Label">
                  <input value={editionLabel} onChange={(e) => setEditionLabel(e.target.value)} required placeholder="Season 1 · Solo" className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                </Field>
                <Field label="Poster Theme">
                  <select value={theme} onChange={(e) => setTheme(e.target.value as EventCupThemeKey)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm">
                    <option value="TOTS">TOTS · Emerald Gold</option>
                    <option value="TOTY">TOTY · Royal Gold</option>
                    <option value="UCL">UCL · Starlight Cyan</option>
                    <option value="CLASSIC">Obsidian · Champagne Gold</option>
                  </select>
                </Field>
                <Field label="Host League (Ballon d'Or)" hint="Auto-selects FC ARENA GLOBAL">
                  <select
                    value={selectedLeagueId}
                    onChange={(e) => setSelectedLeagueId(e.target.value)}
                    className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm"
                  >
                    {hostLeagues.length > 0 ? (
                      hostLeagues.map((lg) => (
                        <option key={lg.id} value={lg.id}>
                          {lg.name} ({lg.memberCount}/{lg.maxMembers})
                        </option>
                      ))
                    ) : (
                      <option value="">FC ARENA GLOBAL (auto)</option>
                    )}
                  </select>
                </Field>
              </div>
              {(selectedCreateLeague?.privateTournamentsCount ?? 0) > 0 ? (
                <div
                  role="alert"
                  className="mt-3 rounded-xl border border-amber-500/45 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200"
                >
                  <strong>Warning:</strong> {selectedCreateLeague!.name} currently has{' '}
                  {selectedCreateLeague!.privateTournamentsCount} private tournament
                  {selectedCreateLeague!.privateTournamentsCount === 1 ? '' : 's'}. Hosting a public Event Cup here auto-joins registrants into this league — prefer a dedicated public events league (e.g. FC ARENA EVENTS) if you want private tournaments isolated.
                </div>
              ) : null}
            </section>

            {/* Step 2: Format & Slots */}
            <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8A631F] dark:text-[#D9B977]">Step 2 of 4</p>
              <h2 className="mt-0.5 text-base font-black text-[var(--theme-text)]">Format &amp; Total Players (Slots)</h2>
              <div className="mt-3 grid gap-3.5 sm:grid-cols-3">
                <Field label="Competition Format" hint="Choose League, Knockout, or Groups + KO">
                  <select value={competitionFormat} onChange={(e) => setCompetitionFormat(e.target.value as typeof competitionFormat)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm">
                    <option value="GROUP_STAGE_KNOCKOUT">Groups + Knockout</option>
                    <option value="LEAGUE_ROUND_ROBIN">League (Round Robin)</option>
                    <option value="DOUBLE_ROUND_ROBIN">League (Home &amp; Away)</option>
                    <option value="SINGLE_ELIMINATION">Pure Knockout</option>
                    <option value="UCL_CUP">Champions Cup (Groups + KO)</option>
                  </select>
                </Field>
                <Field label="Match Legs">
                  <select
                    value={competitionFormat === 'DOUBLE_ROUND_ROBIN' ? 'HOME_AWAY' : legType}
                    disabled={competitionFormat === 'DOUBLE_ROUND_ROBIN'}
                    onChange={(e) => setLegType(e.target.value as typeof legType)}
                    className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm disabled:opacity-60"
                  >
                    <option value="SINGLE_LEG">Single Leg</option>
                    <option value="HOME_AWAY">Home &amp; Away (2 Legs)</option>
                  </select>
                </Field>
                <Field label="Custom Slot Cap (4–1024)" hint="Any count you want — no fixed 64">
                  <input type="number" min={4} max={1024} required value={slotCap} onChange={(e) => setSlotCap(e.target.value)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm tabular-nums" />
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {['16', '32', '64', '100', '128', '256'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setSlotCap(preset)}
                        className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold tabular-nums ${
                          slotCap === preset ? 'border-[#D9B977] bg-[#0C1722] text-[#D9B977]' : 'border-[var(--theme-border)] text-[var(--theme-text-secondary)]'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </Field>
              </div>
            </section>

            {/* Step 3: Schedule Dates (IST) */}
            <section className="rounded-[20px] border border-[#D9B977]/45 bg-[var(--theme-surface)] p-5">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8A631F] dark:text-[#D9B977]">Step 3 of 4</p>
              <h2 className="mt-0.5 text-base font-black text-[var(--theme-text)]">Tournament Dates (IST)</h2>
              <p className="mt-0.5 text-xs text-[var(--theme-text-secondary)]">
                Shown clearly to all players on Home Banner, Popup, Event Cup Hub &amp; WhatsApp Share Link.
              </p>
              <div className="mt-3 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Registration Closes (IST)" hint="Last date/time to join">
                  <input type="datetime-local" value={createRegCloseIst} onChange={(e) => setCreateRegCloseIst(e.target.value)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                </Field>
                <Field label="Tournament Starts (IST)" hint="Kickoff date shown to players">
                  <input type="datetime-local" value={createStartIst} onChange={(e) => setCreateStartIst(e.target.value)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                </Field>
                <Field label="Final / End Date (IST)" hint="Optional expected finish">
                  <input type="datetime-local" value={createEndIst} onChange={(e) => setCreateEndIst(e.target.value)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                </Field>
                <Field label="Daily Window Hour (IST)" hint="7 = 7:00 AM → 7:00 AM IST">
                  <input type="number" min={0} max={23} value={windowStartHourIst} onChange={(e) => setWindowStartHourIst(Number(e.target.value))} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm tabular-nums" />
                </Field>
              </div>
              {createRegCloseIst || createStartIst || createEndIst ? (
                <div className="mt-3 rounded-xl border border-[#D9B977]/35 bg-[#0C1722] px-3.5 py-2.5 text-xs" style={{ color: '#E2E8F0' }}>
                  <span className="font-bold" style={{ color: '#D9B977' }}>Players will see: </span>
                  {createRegCloseIst ? `Reg closes ${formatIstShort(fromIstDateTimeLocal(createRegCloseIst))} · ` : ''}
                  {createStartIst ? `Starts ${formatIstShort(fromIstDateTimeLocal(createStartIst))}` : 'Start date TBA'}
                  {createEndIst ? ` · Ends ${formatIstShort(fromIstDateTimeLocal(createEndIst))}` : ''}
                </div>
              ) : null}
            </section>

            {/* Step 4: Prizes & Create */}
            <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8A631F] dark:text-[#D9B977]">Step 4 of 4</p>
              <h2 className="mt-0.5 text-base font-black text-[var(--theme-text)]">Prizes &amp; Launch</h2>
              <div className="mt-3 grid gap-3.5 sm:grid-cols-3">
                <Field label="1st Champion Prize">
                  <input value={firstPrize} onChange={(e) => setFirstPrize(e.target.value)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                </Field>
                <Field label="2nd Runner-Up Prize">
                  <input value={secondPrize} onChange={(e) => setSecondPrize(e.target.value)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                </Field>
                <Field label="Top Referrer Prize" hint="Keep short for clean podium">
                  <input value={topReferrerPrize} onChange={(e) => setTopReferrerPrize(e.target.value)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                </Field>
              </div>
              <div className="mt-3.5">
                <Field label="WhatsApp Group / Channel Link (Optional)" hint="Shown ONLY to confirmed players right after joining. Use https://chat.whatsapp.com/... or https://whatsapp.com/channel/...">
                  <input
                    type="url"
                    value={createWhatsappUrl}
                    onChange={(e) => setCreateWhatsappUrl(e.target.value)}
                    placeholder="https://chat.whatsapp.com/..."
                    className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm"
                  />
                </Field>
              </div>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-[var(--theme-text-secondary)]">
                  Starts with Popup OFF so you can check the link &amp; dates before broadcasting to all users.
                </p>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-11 shrink-0 rounded-xl px-6 text-sm font-extrabold shadow-md disabled:opacity-50"
                  style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
                >
                  {busy ? 'Creating…' : 'Create Event Cup →'}
                </button>
              </div>
            </section>
          </form>
        ) : null}

        {studioTab !== 'CREATE' && !selected ? (
          <FcEmptyState title="No Event Cups yet" description="Switch to + Create to launch your first Monthly Event Cup." />
        ) : null}

        {/* ROSTER & LIVE CONTROL TAB */}
        {studioTab === 'ROSTER' && selected ? (
          <div className="space-y-4">
            {(selectedCampaignLeague?.privateTournamentsCount ?? 0) > 0 ? (
              <div
                role="alert"
                className="rounded-xl border border-amber-500/45 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
              >
                <strong>Isolation warning:</strong> Host league <strong>{selectedCampaignLeague!.name}</strong> has{' '}
                {selectedCampaignLeague!.privateTournamentsCount} private tournament
                {selectedCampaignLeague!.privateTournamentsCount === 1 ? '' : 's'}. Keep private cups set to <strong>Private + Admin Only</strong> so public Event Cup joiners cannot see or register for them.
              </div>
            ) : null}
            {/* Share Invite Link Card (Always Prominent!) */}
            <section
              className="rounded-[20px] border border-[#D9B977]/50 p-4 shadow-md"
              style={{ backgroundColor: '#0C1722', color: '#F3F6F5' }}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.14em]" style={{ color: '#D9B977' }}>
                    Share Invite Link
                  </p>
                  <h2 className="mt-0.5 text-base font-black" style={{ color: '#FFFFFF' }}>
                    Invite Players to {selected.name}
                  </h2>
                  <p className="mt-0.5 text-[11px]" style={{ color: '#CBD5E1' }}>
                    Hosted in <strong style={{ color: '#F0D38F' }}>{selected.leagueName || 'FC ARENA GLOBAL'}</strong>
                    {selected.ballonSeason ? ` · Ballon d'Or: ${selected.ballonSeason.name}` : ' · No active Ballon season linked yet'}
                  </p>
                </div>
                <span className="rounded-full border border-emerald-400/35 px-2.5 py-0.5 text-[10px] font-bold" style={{ color: '#A7F3D0', backgroundColor: 'rgba(16,185,129,0.12)' }}>
                  Starts: {formatIstShort(selected.startAt)}
                </span>
              </div>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  readOnly
                  aria-label="Event Cup invite link"
                  value={getEventCupShareUrl(selected)}
                  className="min-h-11 flex-1 rounded-xl border border-white/20 px-3 font-mono text-xs"
                  style={{ backgroundColor: '#132334', color: '#F8FAFC' }}
                />
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => copyShare(getEventCupShareUrl(selected), 'Invite link copied! Paste in WhatsApp / Telegram.')}
                    className="min-h-11 rounded-xl px-2 text-xs font-extrabold"
                    style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
                  >
                    {copiedLink ? 'Copied ✓' : 'Copy Link'}
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(buildEventShareMessage(selected))}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center justify-center rounded-xl border border-emerald-400/45 px-2 text-xs font-extrabold"
                    style={{ backgroundColor: 'rgba(16,185,129,0.18)', color: '#A7F3D0' }}
                  >
                    WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      const shareUrl = getEventCupShareUrl(selected);
                      const msg = buildEventShareMessage(selected);
                      if (typeof navigator !== 'undefined' && navigator.share) {
                        void navigator.share({ title: selected.name, text: msg, url: shareUrl }).catch(() => {
                          copyShare(msg, 'Invite message copied!');
                        });
                      } else {
                        copyShare(msg, 'Full invite message + dates copied!');
                      }
                    }}
                    className="min-h-11 rounded-xl border border-white/25 px-2 text-xs font-bold"
                    style={{ color: '#FFFFFF', backgroundColor: 'rgba(255,255,255,0.08)' }}
                  >
                    Share
                  </button>
                </div>
              </div>
              <p className="mt-2 whitespace-pre-line rounded-xl border border-white/10 bg-black/25 px-3 py-2 font-mono text-[10px] leading-relaxed" style={{ color: '#CBD5E1' }}>
                {buildEventShareMessage(selected)}
              </p>
            </section>

            <div className="rounded-[20px] border border-[#D9B977]/40 p-4" style={{ backgroundColor: '#0C1722', color: '#F3F6F5' }}>
              <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5">
                  <p className="text-lg font-black tabular-nums" style={{ color: '#D9B977' }}>{selected.slotsFilled}/{selected.slotCap}</p>
                  <p className="text-[10px] font-semibold" style={{ color: '#CBD5E1' }}>Confirmed</p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5">
                  <p className="text-lg font-black tabular-nums" style={{ color: '#FFFFFF' }}>{selected.waitlistCount}</p>
                  <p className="text-[10px] font-semibold" style={{ color: '#CBD5E1' }}>Waitlist</p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5">
                  <p className="text-xs font-black uppercase leading-7" style={{ color: selected.popup.enabled ? '#34D399' : '#94A3B8' }}>
                    {selected.popup.enabled ? 'Popup ON' : 'Popup OFF'}
                  </p>
                  <p className="text-[10px] font-semibold" style={{ color: '#CBD5E1' }}>
                    {selected.tournamentStatus === 'REGISTRATION_OPEN'
                      ? 'REG OPEN'
                      : selected.tournamentStatus === 'REGISTRATION_CLOSED'
                        ? 'REG CLOSED'
                        : selected.tournamentStatus}
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-2.5">
                  <p className="text-[11px] font-black leading-7" style={{ color: '#F0D38F' }}>
                    {selected.startAt ? formatIstShort(selected.startAt) : 'Not Set'}
                  </p>
                  <p className="text-[10px] font-semibold" style={{ color: '#CBD5E1' }}>Start Date</p>
                </div>
              </div>

              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void patchCampaign(
                        { popupEnabled: !selected.popup.enabled, ...(!selected.popup.enabled ? { bumpPopupVersion: true } : {}) },
                        selected.popup.enabled ? 'App-open popup turned OFF.' : 'App-open popup turned ON for all users!',
                      )
                    }
                    className="min-h-10 flex-1 rounded-full px-4 text-xs font-extrabold"
                    style={
                      selected.popup.enabled
                        ? { backgroundColor: '#34D399', color: '#052E16' }
                        : { border: '1px solid rgba(217,185,119,0.55)', color: '#D9B977' }
                    }
                  >
                    {selected.popup.enabled ? 'Hide Popup' : 'Show Popup'}
                  </button>
                  {selected.status === 'OPEN' && selected.tournamentStatus === 'REGISTRATION_OPEN' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void closeRegistrationForDraw()}
                      className="min-h-10 flex-1 rounded-full px-4 text-xs font-extrabold disabled:opacity-50"
                      style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
                    >
                      Close Reg for Draw
                    </button>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {(['OPEN', 'LIVE', 'COMPLETED', 'ARCHIVED'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={busy || (selected.status === st && selected.tournamentStatus !== 'REGISTRATION_CLOSED')}
                      onClick={() => void patchCampaign({ status: st }, `Status changed to ${st}.`)}
                      className="min-h-10 rounded-full border border-white/20 px-2 text-[11px] font-bold disabled:border-[#D9B977] disabled:text-[#D9B977]"
                      style={{ color: '#FFFFFF' }}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
              <p className="mt-2.5 text-[10px]" style={{ color: '#94A3B8' }}>
                Order: 1) Set Dates &amp; Share Link → 2) OPEN → 3) Close Reg → 4) Groups &amp; Fixtures → 5) LIVE → 6) Publish Proof.
              </p>

              {/* Inline Edit Schedule Dates (IST) */}
              <div className="mt-3 border-t border-white/10 pt-3">
                <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.14em]" style={{ color: '#D9B977' }}>
                  Edit Schedule Dates (IST)
                </p>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="space-y-1">
                    <span className="block text-[10px] font-semibold" style={{ color: '#CBD5E1' }}>Reg Closes (IST)</span>
                    <input
                      type="datetime-local"
                      value={editRegCloseIst}
                      onChange={(e) => setEditRegCloseIst(e.target.value)}
                      className="min-h-10 w-full rounded-xl border border-white/20 px-2.5 text-xs"
                      style={{ backgroundColor: '#132334', color: '#FFFFFF' }}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10px] font-semibold" style={{ color: '#CBD5E1' }}>Starts (IST)</span>
                    <input
                      type="datetime-local"
                      value={editStartIst}
                      onChange={(e) => setEditStartIst(e.target.value)}
                      className="min-h-10 w-full rounded-xl border border-white/20 px-2.5 text-xs"
                      style={{ backgroundColor: '#132334', color: '#FFFFFF' }}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10px] font-semibold" style={{ color: '#CBD5E1' }}>Ends (IST)</span>
                    <input
                      type="datetime-local"
                      value={editEndIst}
                      onChange={(e) => setEditEndIst(e.target.value)}
                      className="min-h-10 w-full rounded-xl border border-white/20 px-2.5 text-xs"
                      style={{ backgroundColor: '#132334', color: '#FFFFFF' }}
                    />
                  </label>
                  <div className="flex items-end">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void saveScheduleDates()}
                      className="min-h-10 w-full rounded-xl px-3 text-xs font-extrabold disabled:opacity-50"
                      style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
                    >
                      Save Dates
                    </button>
                  </div>
                </div>
              </div>

              {/* Inline Customize Slot Cap & Format */}
              <div className="mt-3 border-t border-white/10 pt-3">
                <p className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.14em]" style={{ color: '#D9B977' }}>
                  Edit Format &amp; Slot Cap
                </p>
                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    aria-label="Edit format"
                    value={editFormat}
                    onChange={(e) => setEditFormat(e.target.value)}
                    className="min-h-10 rounded-xl border border-white/20 px-3 text-xs"
                    style={{ backgroundColor: '#132334', color: '#FFFFFF' }}
                  >
                    <option value="GROUP_STAGE_KNOCKOUT">Groups + Knockout</option>
                    <option value="LEAGUE_ROUND_ROBIN">League (Round Robin)</option>
                    <option value="DOUBLE_ROUND_ROBIN">League (Home &amp; Away)</option>
                    <option value="SINGLE_ELIMINATION">Pure Knockout</option>
                    <option value="UCL_CUP">Champions Cup</option>
                  </select>
                  <input
                    type="number"
                    min={4}
                    max={1024}
                    aria-label="Edit slot cap"
                    value={editSlotCap}
                    onChange={(e) => setEditSlotCap(e.target.value)}
                    placeholder="Slot cap (4–1024)"
                    className="min-h-10 rounded-xl border border-white/20 px-3 text-xs tabular-nums"
                    style={{ backgroundColor: '#132334', color: '#FFFFFF' }}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const cap = Number(editSlotCap);
                      if (!Number.isInteger(cap) || cap < 4 || cap > 1024) {
                        setError('Slot cap must be between 4 and 1024.');
                        return;
                      }
                      if (cap < selected.slotsFilled) {
                        setError(
                          `Slot cap (${cap}) cannot be lower than confirmed players (${selected.slotsFilled}). Remove players first or enter at least ${selected.slotsFilled}.`,
                        );
                        return;
                      }
                      void patchCampaign(
                        { slotCap: cap, competitionFormat: editFormat },
                        `Updated to ${cap} slots · ${editFormat.replaceAll('_', ' ')}.`,
                        true,
                      );
                    }}
                    className="min-h-10 rounded-xl border border-[#D9B977]/60 px-3 text-xs font-extrabold disabled:opacity-50"
                    style={{ color: '#D9B977' }}
                  >
                    Save Format / Slots
                  </button>
                </div>
              </div>

              {/* Inline WhatsApp Group / Channel Link (Confirmed Players Only) */}
              <div className="mt-3 border-t border-white/10 pt-3">
                <p className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.14em]" style={{ color: '#6EE7B7' }}>
                  Confirmed-Player WhatsApp Group / Channel Link
                </p>
                <p className="mb-2 text-[11px]" style={{ color: '#94A3B8' }}>
                  Hidden from public pages &amp; waitlisted users. Only confirmed players see a 1-tap Join button after registration.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="url"
                    aria-label="WhatsApp group or channel link"
                    value={editWhatsappUrl}
                    onChange={(e) => setEditWhatsappUrl(e.target.value)}
                    placeholder="https://chat.whatsapp.com/..."
                    className="min-h-10 flex-1 rounded-xl border border-white/20 px-3 text-xs"
                    style={{ backgroundColor: '#132334', color: '#FFFFFF' }}
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const waError = validateWhatsappGroupUrlInput(editWhatsappUrl);
                        if (waError) {
                          setError(waError);
                          return;
                        }
                        void patchCampaign(
                          { whatsappGroupUrl: editWhatsappUrl.trim() || null },
                          editWhatsappUrl.trim()
                            ? 'WhatsApp group link saved for confirmed players.'
                            : 'WhatsApp group link cleared.',
                          true,
                        );
                      }}
                      className="min-h-10 rounded-xl px-4 text-xs font-extrabold disabled:opacity-50"
                      style={{ background: 'linear-gradient(135deg, #34D399 0%, #10B981 100%)', color: '#052E16' }}
                    >
                      Save Link
                    </button>
                    {selected.whatsappGroupUrl || editWhatsappUrl.trim() ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditWhatsappUrl('');
                          void patchCampaign(
                            { whatsappGroupUrl: null },
                            'WhatsApp group link cleared.',
                            true,
                          );
                        }}
                        className="min-h-10 rounded-xl border border-white/25 px-3 text-xs font-bold disabled:opacity-50"
                        style={{ color: '#FFFFFF' }}
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-black text-[var(--theme-text)]">Registered Players &amp; Waitlist</h2>
                <input
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder="Search name, code, UID, slot…"
                  className="theme-input min-h-10 w-full rounded-xl border px-3 text-xs sm:w-56"
                />
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {(['ALL', 'CONFIRMED', 'WAITLISTED', 'DISQUALIFIED', 'WITHDRAWN'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setRosterFilter(f);
                      void loadRoster(selected.id, f);
                    }}
                    className={`min-h-9 rounded-full border px-3 text-[11px] font-bold ${
                      rosterFilter === f
                        ? ''
                        : 'border-[var(--theme-border)] bg-[var(--theme-elevated)] text-[var(--theme-text)]'
                    }`}
                    style={
                      rosterFilter === f
                        ? { borderColor: '#D9B977', backgroundColor: '#0C1722', color: '#D9B977' }
                        : undefined
                    }
                  >
                    {f}
                  </button>
                ))}
              </div>
              {rosterError ? (
                <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                  <span>{rosterError}</span>
                  <button
                    type="button"
                    onClick={() => void loadRoster(selected.id, rosterFilter)}
                    className="min-h-8 rounded-lg border border-rose-400/45 px-2.5 text-xs font-bold"
                  >
                    Retry
                  </button>
                </div>
              ) : null}
              <div className="mt-3 overflow-x-auto">
                {(() => {
                  const q = rosterSearch.trim().toLowerCase();
                  const filtered = roster.filter((r) => {
                    if (!q) return true;
                    return (
                      r.displayName.toLowerCase().includes(q) ||
                      (r.playerCode?.toLowerCase().includes(q) ?? false) ||
                      (r.maskedGameUid?.toLowerCase().includes(q) ?? false) ||
                      (r.groupName?.toLowerCase().includes(q) ?? false) ||
                      String(r.slotNumber ?? '').includes(q)
                    );
                  });
                  if (!filtered.length) {
                    return <p className="py-6 text-center text-sm text-[var(--theme-text-secondary)]">No players match this filter.</p>;
                  }
                  return (
                    <table className="w-full min-w-[560px] text-left text-xs tabular-nums">
                      <thead>
                        <tr className="border-b border-[var(--theme-border)] text-[var(--theme-text-secondary)]">
                          <th className="py-2 pr-2">Slot</th>
                          <th className="py-2 pr-2">Player</th>
                          <th className="py-2 pr-2">UID</th>
                          <th className="py-2 pr-2">Group</th>
                          <th className="py-2 pr-2">Status</th>
                          <th className="py-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.map((row) => (
                          <tr key={row.id} className="border-b border-[var(--theme-border)]/50 last:border-0">
                            <td className="py-2 pr-2 font-black">
                              {row.status === 'CONFIRMED'
                                ? `#${row.slotNumber ?? '—'}`
                                : row.status === 'WAITLISTED'
                                  ? `WL #${row.waitlistOrder ?? '—'}`
                                  : '—'}
                            </td>
                            <td className="py-2 pr-2">
                              <p className="font-bold text-[var(--theme-text)] [overflow-wrap:anywhere]">
                                {row.displayName} {row.isVerified ? '✓' : ''}
                              </p>
                              <p className="font-mono text-[10px] text-[var(--theme-text-secondary)]">{row.playerCode ?? '—'}</p>
                            </td>
                            <td className="py-2 pr-2 font-mono">{row.maskedGameUid ?? '—'}</td>
                            <td className="py-2 pr-2">{row.groupName ?? 'Unassigned'}</td>
                            <td className="py-2 pr-2">
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  row.status === 'CONFIRMED'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : row.status === 'WAITLISTED'
                                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                }`}
                              >
                                {row.status}
                              </span>
                            </td>
                            <td className="py-2 text-right">
                              {['CONFIRMED', 'WAITLISTED'].includes(row.status) ? (
                                <div className="inline-flex gap-1.5">
                                  <button type="button" disabled={busy} onClick={() => void removeRosterEntry(row, 'WITHDRAWN')} className="min-h-9 rounded-lg border border-[var(--theme-border)] px-2.5 text-[11px] font-bold">
                                    Remove
                                  </button>
                                  <button type="button" disabled={busy} onClick={() => void removeRosterEntry(row, 'DISQUALIFIED')} className="min-h-9 rounded-lg border border-rose-400/50 px-2.5 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                                    DQ
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[11px] text-[var(--theme-text-secondary)]">Inactive</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                })()}
              </div>
            </div>

            {/* Danger Zone: Safe Delete & Recreate */}
            <section className="rounded-[20px] border border-rose-400/40 bg-rose-500/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-rose-700 dark:text-rose-300">
                    Danger Zone · Mistake Recovery
                  </p>
                  <h3 className="mt-0.5 text-sm font-black text-[var(--theme-text)]">
                    Delete &amp; Recreate Event Cup
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--theme-text-secondary)]">
                    {selected.canDelete === false
                      ? selected.deleteBlockReason
                      : `Permanently removes "${selected.name}", ${selected.slotsFilled} confirmed, ${selected.waitlistCount} waitlisted, and ${selected.fixtureCount ?? 0} unplayed fixture(s). Allowed only before any match is verified.`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selected.canDelete === false ? (
                    <button
                      type="button"
                      disabled={busy || selected.status === 'ARCHIVED'}
                      onClick={() => void patchCampaign({ status: 'ARCHIVED', popupEnabled: false }, 'Event Cup archived & popup turned OFF.')}
                      className="min-h-10 rounded-xl border border-amber-500/50 px-4 text-xs font-bold text-amber-800 dark:text-amber-200 disabled:opacity-50"
                    >
                      Archive Instead
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setDeleteConfirmText('');
                        setDeleteModalOpen(true);
                      }}
                      className="min-h-10 rounded-xl bg-rose-600 px-4 text-xs font-extrabold text-white shadow-sm disabled:opacity-50"
                    >
                      Delete Event Cup
                    </button>
                  )}
                </div>
              </div>
            </section>
          </div>
        ) : null}

        {/* CLAIMS TAB */}
        {studioTab === 'CLAIMS' && selected ? (
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4">
            <h2 className="text-base font-black text-[var(--theme-text)]">
              Walkover &amp; Extension Queue ({pendingClaimsCount} pending)
            </h2>
            {claimsError ? (
              <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                <span>{claimsError}</span>
                <button
                  type="button"
                  onClick={() => void loadClaims(selected.id)}
                  className="min-h-8 rounded-lg border border-rose-400/45 px-2.5 text-xs font-bold"
                >
                  Retry
                </button>
              </div>
            ) : claims.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--theme-text-secondary)]">No no-show claims or extension requests yet.</p>
            ) : (
              <div className="mt-3 space-y-3">
                {claims.map((c) => (
                  <div key={c.id} className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3.5">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#8A631F] dark:text-[#D9B977]">
                      {c.kind} · {c.status} · {c.roundName}
                    </p>
                    <p className="mt-1 text-sm font-bold text-[var(--theme-text)]">
                      {c.claimantName} ({c.claimantChats} chats · Ready {c.claimantReadyAt ? '✓' : '—'}) vs {c.opponentName} ({c.opponentChats} chats · Ready {c.opponentReadyAt ? '✓' : '—'})
                    </p>
                    <p className="mt-1 text-xs text-[var(--theme-text-secondary)]">{c.reason}</p>
                    {(() => {
                      const safeScreenshotUrl = safeHttpUrl(c.screenshotUrl);
                      return safeScreenshotUrl ? (
                        <a href={safeScreenshotUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-bold text-[var(--theme-primary)] underline">
                          View screenshot proof ↗
                        </a>
                      ) : null;
                    })()}
                    {c.status === 'PENDING' ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" disabled={busy} onClick={() => void decideClaim(c.id, 'AWARD_WALKOVER')} className="min-h-10 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white">
                          Award {selected.walkoverScore}–0
                        </button>
                        <button type="button" disabled={busy} onClick={() => void decideClaim(c.id, 'DOUBLE_FORFEIT')} className="min-h-10 rounded-xl border border-rose-400/50 px-3 text-xs font-bold text-rose-700 dark:text-rose-300">
                          Double 0–0
                        </button>
                        <button type="button" disabled={busy} onClick={() => void decideClaim(c.id, 'EXTEND')} className="min-h-10 rounded-xl border border-[#D9B977]/60 px-3 text-xs font-bold text-[#8A631F] dark:text-[#D9B977]">
                          Extend +6h
                        </button>
                        <button type="button" disabled={busy} onClick={() => void decideClaim(c.id, 'REJECT')} className="min-h-10 rounded-xl border border-[var(--theme-border)] px-3 text-xs font-semibold">
                          Reject
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {/* PROOF & ALERT TAB */}
        {studioTab === 'PROOF' && selected ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <form onSubmit={(e) => void publishProof(e)} className="space-y-3 rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
              <h2 className="text-base font-black text-[var(--theme-text)]">Publish Winner Prize Proof</h2>
              <Field label="Winner Name">
                <input value={winnerName} onChange={(e) => setWinnerName(e.target.value)} required className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
              </Field>
              <Field label="Winner Player Code">
                <input value={winnerCode} onChange={(e) => setWinnerCode(e.target.value)} placeholder="FCA-P-000004" className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm font-mono" />
              </Field>
              <Field label="Final Score">
                <input value={finalScore} onChange={(e) => setFinalScore(e.target.value)} placeholder="3–1" className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm tabular-nums" />
              </Field>
              <Field label="Masked Delivery Ref ID">
                <input value={prizeRefId} onChange={(e) => setPrizeRefId(e.target.value)} required placeholder="SP-2027-0115" className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm font-mono" />
              </Field>
              <button
                type="submit"
                disabled={busy}
                className="min-h-11 w-full rounded-xl text-sm font-extrabold disabled:opacity-50"
                style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
              >
                Mark Proof Verified
              </button>
            </form>

            <form onSubmit={(e) => void sendBroadcast(e)} className="space-y-3 rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
              <h2 className="text-base font-black text-[var(--theme-text)]">Broadcast Event Alert</h2>
              <Field label="Target Audience">
                <select value={alertAudience} onChange={(e) => setAlertAudience(e.target.value as 'ALL_OPT_IN' | 'REGISTERED_ONLY' | 'ALL_ACTIVE')} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm">
                  <option value="ALL_OPT_IN">Opted-In Next Cup ({selected.alertOptInCount ?? 0})</option>
                  <option value="REGISTERED_ONLY">Registered Players ({selected.slotsFilled + selected.waitlistCount})</option>
                  <option value="ALL_ACTIVE">All Active Users</option>
                </select>
              </Field>
              <Field label="Notification Title">
                <input value={alertTitle} onChange={(e) => setAlertTitle(e.target.value)} required maxLength={90} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
              </Field>
              <Field label="Notification Message">
                <textarea value={alertMessage} onChange={(e) => setAlertMessage(e.target.value)} required maxLength={220} rows={3} className="theme-input w-full rounded-xl border px-3 py-2 text-sm" />
              </Field>
              <button
                type="submit"
                disabled={busy}
                className="min-h-11 w-full rounded-xl text-sm font-extrabold disabled:opacity-50"
                style={{ backgroundColor: '#0C1722', color: '#D9B977' }}
              >
                Send Alert
              </button>
            </form>
          </div>
        ) : null}
      </div>

      {/* Delete Confirmation Modal */}
      {deleteModalOpen && selected ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-event-cup-title"
        >
          <div className="w-full max-w-md rounded-[22px] border border-rose-400/50 bg-[var(--theme-surface)] p-5 shadow-2xl">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-rose-700 dark:text-rose-300">
              Confirm Permanent Delete
            </p>
            <h2 id="delete-event-cup-title" className="mt-1 text-lg font-black text-[var(--theme-text)] [overflow-wrap:anywhere]">
              Delete &ldquo;{selected.name}&rdquo;?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--theme-text-secondary)]">
              This will permanently remove this Event Cup and its linked tournament, leaving all normal user/league tournaments untouched. You can create a fresh Event Cup right after.
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-2.5 text-center text-xs tabular-nums">
              <div>
                <p className="font-black text-[var(--theme-text)]">{selected.slotsFilled}</p>
                <p className="text-[10px] text-[var(--theme-text-secondary)]">Confirmed</p>
              </div>
              <div>
                <p className="font-black text-[var(--theme-text)]">{selected.waitlistCount}</p>
                <p className="text-[10px] text-[var(--theme-text-secondary)]">Waitlist</p>
              </div>
              <div>
                <p className="font-black text-[var(--theme-text)]">{selected.fixtureCount ?? 0}</p>
                <p className="text-[10px] text-[var(--theme-text-secondary)]">Fixtures</p>
              </div>
            </div>
            {selected.slotsFilled + selected.waitlistCount > 0 ? (
              <label className="mt-3 block space-y-1">
                <span className="block text-[11px] font-bold text-[var(--theme-text)]">
                  Type <span className="font-mono text-rose-600 dark:text-rose-300">DELETE</span> to confirm removing registered players
                </span>
                <input
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  autoFocus
                  className="theme-input min-h-11 w-full rounded-xl border px-3 font-mono text-sm"
                />
              </label>
            ) : null}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setDeleteModalOpen(false);
                  setDeleteConfirmText('');
                }}
                className="min-h-11 rounded-xl border border-[var(--theme-border)] px-4 text-xs font-bold text-[var(--theme-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  (selected.slotsFilled + selected.waitlistCount > 0 &&
                    deleteConfirmText.trim().toUpperCase() !== 'DELETE')
                }
                onClick={() => void handleDeleteCampaign()}
                className="min-h-11 rounded-xl bg-rose-600 px-5 text-xs font-extrabold text-white disabled:opacity-45"
              >
                {busy ? 'Deleting…' : 'Yes, Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
