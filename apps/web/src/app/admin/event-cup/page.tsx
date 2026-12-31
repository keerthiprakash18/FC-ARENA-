'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AppShell } from '@/components/app/app-shell';
import type { EventCampaignSummary, EventCupThemeKey } from '@/components/event-cup/event-cup-theme';
import { FcEmptyState, FcErrorState, FcLoadingScreen } from '@/components/fc/fc-ui';
import { authenticatedRequest, getCurrentUser, type CurrentUser } from '@/lib/auth-client';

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
  const [rosterFilter, setRosterFilter] = useState<'ALL' | 'CONFIRMED' | 'WAITLISTED' | 'DISQUALIFIED' | 'WITHDRAWN'>('ALL');
  const [rosterSearch, setRosterSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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
  const [editSlotCap, setEditSlotCap] = useState<string>('');
  const [editFormat, setEditFormat] = useState<string>('GROUP_STAGE_KNOCKOUT');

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
    } catch {
      setClaims([]);
    }
  }, []);

  const loadRoster = useCallback(async (campaignId: string, status = 'ALL') => {
    try {
      const qs = status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : '';
      const res = await authenticatedRequest<{ data: { entries: EventRosterRow[] } }>(
        `/admin/event-cup/${encodeURIComponent(campaignId)}/entries${qs}`,
      );
      setRoster(res.data.entries ?? []);
    } catch {
      setRoster([]);
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const current = await getCurrentUser();
      setUser(current);
      if (current.role !== 'SUPER_ADMIN') {
        setError('Only FC ARENA owners (Super Admin) can access Event Cup Studio.');
        return;
      }
      const res = await authenticatedRequest<{ data: { campaigns: EventCampaignSummary[] } }>(
        '/admin/event-cup',
      );
      const list = res.data.campaigns ?? [];
      setCampaigns(list);
      if (list.length === 0) {
        setStudioTab('CREATE');
      } else {
        const firstId = selectedId || list[0]?.id || '';
        if (firstId) {
          setSelectedId(firstId);
          const cur = list.find((c) => c.id === firstId) ?? list[0];
          if (cur) {
            setEditSlotCap(String(cur.slotCap));
            setEditFormat(cur.competitionFormat || 'GROUP_STAGE_KNOCKOUT');
          }
          await Promise.all([loadClaims(firstId), loadRoster(firstId, rosterFilter)]);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Event Cup Studio.');
    } finally {
      setLoading(false);
    }
  }, [selectedId, loadClaims, loadRoster, rosterFilter]);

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
    try {
      await authenticatedRequest('/admin/event-cup', {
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
          firstPrize: firstPrize.trim(),
          secondPrize: secondPrize.trim(),
          topReferrerPrize: topReferrerPrize.trim(),
          popupEnabled: false,
        }),
      });
      setName('');
      setNotice('Event Cup created! Toggle Show Popup whenever ready to launch to all users.');
      setStudioTab('ROSTER');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create Event Cup.');
    } finally {
      setBusy(false);
    }
  }

  async function patchCampaign(patch: Record<string, unknown>, msg: string) {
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
      await loadAll();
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
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close registration.');
    } finally {
      setBusy(false);
    }
  }

  async function removeRosterEntry(entry: EventRosterRow, status: 'WITHDRAWN' | 'DISQUALIFIED') {
    if (!selected) return;
    const confirmed = window.confirm(
      `${status === 'DISQUALIFIED' ? 'Disqualify' : 'Remove'} ${entry.displayName}?${
        entry.status === 'CONFIRMED' && selected.status === 'OPEN'
          ? ' Waitlist #1 will auto-promote FIFO.'
          : ''
      }`,
    );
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
      await loadAll();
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
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish proof.');
    } finally {
      setBusy(false);
    }
  }

  async function sendBroadcast(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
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
      await loadClaims(selected.id);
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
        </section>

        {error ? (
          <p role="alert" className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">{error}</p>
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
                  setEditSlotCap(String(c.slotCap));
                  setEditFormat(c.competitionFormat || 'GROUP_STAGE_KNOCKOUT');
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
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
            <h2 className="text-base font-black text-[var(--theme-text)]">Launch New Monthly Event Cup</h2>
            <form onSubmit={(e) => void createCampaign(e)} className="mt-4 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Event Cup Name">
                <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Jan Star Pass Cup" className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
              </Field>
              <Field label="Edition Label">
                <input value={editionLabel} onChange={(e) => setEditionLabel(e.target.value)} required className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
              </Field>
              <Field label="Format" hint="League, Knockout, or Groups + KO">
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
              <Field label="Theme Skin">
                <select value={theme} onChange={(e) => setTheme(e.target.value as EventCupThemeKey)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm">
                  <option value="TOTS">TOTS · Emerald Gold</option>
                  <option value="TOTY">TOTY · Royal Gold</option>
                  <option value="UCL">UCL · Starlight Cyan</option>
                  <option value="CLASSIC">Obsidian · Champagne Gold</option>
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
              <Field label="Daily Start Hour (IST)" hint="7 = 7:00 AM → 7:00 AM IST">
                <input type="number" min={0} max={23} value={windowStartHourIst} onChange={(e) => setWindowStartHourIst(Number(e.target.value))} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm tabular-nums" />
              </Field>
              <Field label="1st Champion Prize">
                <input value={firstPrize} onChange={(e) => setFirstPrize(e.target.value)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
              </Field>
              <Field label="2nd Runner-Up Prize">
                <input value={secondPrize} onChange={(e) => setSecondPrize(e.target.value)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
              </Field>
              <Field label="Top Referrer Prize" hint="Keep short for clean podium">
                <input value={topReferrerPrize} onChange={(e) => setTopReferrerPrize(e.target.value)} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
              </Field>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-11 w-full rounded-xl px-4 text-sm font-extrabold disabled:opacity-50"
                  style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
                >
                  Create Event Cup
                </button>
              </div>
            </form>
          </section>
        ) : null}

        {studioTab !== 'CREATE' && !selected ? (
          <FcEmptyState title="No Event Cups yet" description="Switch to + Create to launch your first Monthly Event Cup." />
        ) : null}

        {/* ROSTER & LIVE CONTROL TAB */}
        {studioTab === 'ROSTER' && selected ? (
          <div className="space-y-4">
            <div className="rounded-[20px] border border-[#D9B977]/40 p-4" style={{ backgroundColor: '#0C1722', color: '#F3F6F5' }}>
              <div className="grid grid-cols-3 gap-2 text-center">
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
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void patchCampaign(
                      { popupEnabled: !selected.popup.enabled, ...(!selected.popup.enabled ? { bumpPopupVersion: true } : {}) },
                      selected.popup.enabled ? 'App-open popup turned OFF.' : 'App-open popup turned ON for all users!',
                    )
                  }
                  className="min-h-10 rounded-full px-4 text-xs font-extrabold"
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
                    className="min-h-10 rounded-full px-4 text-xs font-extrabold disabled:opacity-50"
                    style={{ background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)', color: '#0B141E' }}
                  >
                    Close Reg for Draw
                  </button>
                ) : null}
                {(['OPEN', 'LIVE', 'COMPLETED', 'ARCHIVED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    disabled={busy || (selected.status === st && selected.tournamentStatus !== 'REGISTRATION_CLOSED')}
                    onClick={() => void patchCampaign({ status: st }, `Status changed to ${st}.`)}
                    className="min-h-10 rounded-full border border-white/20 px-3 text-[11px] font-bold disabled:border-[#D9B977] disabled:text-[#D9B977]"
                    style={{ color: '#FFFFFF' }}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <p className="mt-2.5 text-[10px]" style={{ color: '#94A3B8' }}>
                Order: 1) OPEN → 2) Close Reg → 3) Groups &amp; Fixtures → 4) LIVE → 5) Publish Proof.
              </p>

              {/* Inline Customize Slot Cap & Format */}
              <div className="mt-3 grid gap-2 border-t border-white/10 pt-3 sm:grid-cols-3">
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
                    void patchCampaign(
                      { slotCap: cap, competitionFormat: editFormat },
                      `Updated to ${cap} slots · ${editFormat.replaceAll('_', ' ')}.`,
                    );
                  }}
                  className="min-h-10 rounded-xl border border-[#D9B977]/60 px-3 text-xs font-extrabold disabled:opacity-50"
                  style={{ color: '#D9B977' }}
                >
                  Save Format / Slots
                </button>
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
          </div>
        ) : null}

        {/* CLAIMS TAB */}
        {studioTab === 'CLAIMS' && selected ? (
          <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4">
            <h2 className="text-base font-black text-[var(--theme-text)]">
              Walkover &amp; Extension Queue ({pendingClaimsCount} pending)
            </h2>
            {claims.length === 0 ? (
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
                    {c.screenshotUrl ? (
                      <a href={c.screenshotUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-bold text-[var(--theme-primary)] underline">
                        View screenshot proof ↗
                      </a>
                    ) : null}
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
    </AppShell>
  );
}
