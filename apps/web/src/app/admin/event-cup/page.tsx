'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AppShell } from '@/components/app/app-shell';
import { BackHeader } from '@/components/app/back-header';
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

export default function AdminEventCupPage() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [campaigns, setCampaigns] = useState<EventCampaignSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [claims, setClaims] = useState<WalkoverClaimRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create form
  const [name, setName] = useState('Community TOTS Cup');
  const [editionLabel, setEditionLabel] = useState('Season 1 · Solo');
  const [theme, setTheme] = useState<EventCupThemeKey>('TOTS');
  const [slotCap, setSlotCap] = useState(64);
  const [firstPrize, setFirstPrize] = useState('Star Pass');
  const [secondPrize, setSecondPrize] = useState('Google Play Redeem Code');
  const [topReferrerPrize, setTopReferrerPrize] = useState('Mini Code + Exclusive Legend Frame');
  const [windowStartHourIst, setWindowStartHourIst] = useState(7);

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

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const current = await getCurrentUser();
      setUser(current);
      if (current.role !== 'SUPER_ADMIN') {
        setError('Only FC ARENA owners (Super Admin) can access Event Cup controls.');
        return;
      }
      const res = await authenticatedRequest<{ data: { campaigns: EventCampaignSummary[] } }>(
        '/admin/event-cup',
      );
      setCampaigns(res.data.campaigns ?? []);
      const firstId = selectedId || res.data.campaigns[0]?.id || '';
      if (firstId) {
        setSelectedId(firstId);
        await loadClaims(firstId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Event Cup admin.');
    } finally {
      setLoading(false);
    }
  }, [selectedId, loadClaims]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selected = campaigns.find((c) => c.id === selectedId) ?? null;

  async function createCampaign(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await authenticatedRequest('/admin/event-cup', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          editionLabel: editionLabel.trim(),
          theme,
          status: 'OPEN',
          slotCap: Number(slotCap),
          windowStartHourIst: Number(windowStartHourIst),
          firstPrize: firstPrize.trim(),
          secondPrize: secondPrize.trim(),
          topReferrerPrize: topReferrerPrize.trim(),
          popupEnabled: false,
        }),
      });
      setNotice('Event Cup created! Toggle Popup ON whenever ready to launch to all users.');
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
        <FcLoadingScreen label="Loading Event Cup Owner Controls…" embedded />
      </AppShell>
    );
  }

  if (user?.role !== 'SUPER_ADMIN') {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcErrorState message="Owner only (Super Admin). Ordinary players and league admins cannot manage Monthly Event Cups." />
      </AppShell>
    );
  }

  return (
    <AppShell currentUser={user}>
      <div className="mx-auto max-w-5xl space-y-5 pb-12">
        <BackHeader
          backHref="/event-cup"
          backLabel="Event Cup Hub"
          eyebrow="Super Admin Owner Control"
          title="Monthly Event Cup Control Center"
          subtitle="Create, theme, launch popup, verify prizes, and resolve 24h walkover claims without touching Play Store."
        />

        {error ? <p role="alert" className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">{error}</p> : null}
        {notice ? <p role="status" className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200">{notice}</p> : null}

        {/* Create New Event Cup */}
        <section className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
          <h2 className="text-lg font-black text-[var(--theme-text)]">Create New Monthly Event Cup</h2>
          <form onSubmit={(e) => void createCampaign(e)} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Cup name" className="theme-input min-h-11 rounded-xl border px-3 text-sm" />
            <input value={editionLabel} onChange={(e) => setEditionLabel(e.target.value)} required placeholder="Season 1 · Solo" className="theme-input min-h-11 rounded-xl border px-3 text-sm" />
            <select value={theme} onChange={(e) => setTheme(e.target.value as EventCupThemeKey)} className="theme-input min-h-11 rounded-xl border px-3 text-sm">
              <option value="TOTS">TOTS · Emerald Gold</option>
              <option value="TOTY">TOTY · Royal Gold</option>
              <option value="UCL">UCL · Starlight Cyan</option>
              <option value="CLASSIC">Obsidian · Champagne Gold</option>
            </select>
            <input type="number" min={4} max={1024} value={slotCap} onChange={(e) => setSlotCap(Number(e.target.value))} placeholder="Slot Cap (64/100/200/300)" className="theme-input min-h-11 rounded-xl border px-3 text-sm" />
            <input type="number" min={0} max={23} value={windowStartHourIst} onChange={(e) => setWindowStartHourIst(Number(e.target.value))} placeholder="Start Hour IST (7)" className="theme-input min-h-11 rounded-xl border px-3 text-sm" />
            <input value={firstPrize} onChange={(e) => setFirstPrize(e.target.value)} placeholder="1st Prize" className="theme-input min-h-11 rounded-xl border px-3 text-sm" />
            <input value={secondPrize} onChange={(e) => setSecondPrize(e.target.value)} placeholder="2nd Prize" className="theme-input min-h-11 rounded-xl border px-3 text-sm" />
            <input value={topReferrerPrize} onChange={(e) => setTopReferrerPrize(e.target.value)} placeholder="Top Referrer Prize" className="theme-input min-h-11 rounded-xl border px-3 text-sm" />
            <button type="submit" disabled={busy} className="min-h-11 rounded-xl bg-[#0C1722] px-4 text-sm font-bold text-[#D9B977] disabled:opacity-50">
              Create Event Cup
            </button>
          </form>
        </section>

        {/* Active Campaigns Selector */}
        {campaigns.length === 0 ? (
          <FcEmptyState title="No Event Cups yet" description="Create your first Monthly Event Cup above." />
        ) : (
          <section className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {campaigns.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(c.id);
                    void loadClaims(c.id);
                  }}
                  className={`min-h-11 rounded-xl border px-4 text-xs font-bold transition ${
                    c.id === selectedId
                      ? 'border-[#D9B977] bg-[#0C1722] text-[#D9B977]'
                      : 'border-[var(--theme-border)] bg-[var(--theme-surface)] text-[var(--theme-text)]'
                  }`}
                >
                  {c.name} ({c.slotsFilled}/{c.slotCap} · {c.status})
                </button>
              ))}
            </div>

            {selected ? (
              <>
                {/* Live Popup & Status Control Bar */}
                <div className="rounded-[20px] border border-[#D9B977]/40 bg-[#0C1722] p-5 text-[#F3F6F5]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-[#D9B977]">
                        {selected.theme} · {selected.windowStartHourIst}:00 AM IST Window · {selected.slotsFilled}/{selected.slotCap} Filled ({selected.waitlistCount} Waitlisted)
                      </p>
                      <h3 className="mt-1 text-xl font-black" style={{ color: '#FFFFFF' }}>{selected.name}</h3>
                    </div>
                    <Link
                      href={`/tournaments/${encodeURIComponent(selected.tournamentId)}`}
                      className="inline-flex min-h-11 items-center rounded-xl border border-white/25 px-4 text-xs font-bold"
                      style={{ color: '#FFFFFF' }}
                    >
                      Manage Groups / Draw →
                    </Link>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void patchCampaign(
                          { popupEnabled: !selected.popup.enabled, ...(!selected.popup.enabled ? { bumpPopupVersion: true } : {}) },
                          selected.popup.enabled ? 'App-open popup turned OFF.' : 'App-open popup turned ON for all users!',
                        )
                      }
                      className={`min-h-11 rounded-xl px-4 text-xs font-bold ${
                        selected.popup.enabled
                          ? 'bg-emerald-400 text-[#051912]'
                          : 'border border-[#D9B977]/50 text-[#D9B977]'
                      }`}
                    >
                      Popup: {selected.popup.enabled ? 'ON (Tap to Hide)' : 'OFF (Tap to Show)'}
                    </button>
                    {(['OPEN', 'LIVE', 'COMPLETED', 'ARCHIVED'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={busy || selected.status === st}
                        onClick={() => void patchCampaign({ status: st }, `Status changed to ${st}.`)}
                        className="min-h-11 rounded-xl border border-white/20 px-3 text-xs font-bold text-white disabled:border-[#D9B977] disabled:text-[#D9B977]"
                      >
                        Set {st}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Overdue / Walkover Claims Queue */}
                <div className="rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
                  <h3 className="text-lg font-black text-[var(--theme-text)]">
                    Walkover &amp; Extension Queue ({claims.filter((c) => c.status === 'PENDING').length} pending)
                  </h3>
                  {claims.length === 0 ? (
                    <p className="mt-2 text-sm text-[var(--theme-text-secondary)]">
                      No no-show claims or extension requests yet.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-3">
                      {claims.map((c) => (
                        <div key={c.id} className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="text-xs font-bold uppercase tracking-wider text-[#8A631F] dark:text-[#D9B977]">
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
                            </div>
                            {c.status === 'PENDING' ? (
                              <div className="flex flex-wrap gap-2">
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
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Publish Prize Delivery Proof + Broadcast Alerts */}
                <div className="grid gap-4 lg:grid-cols-2">
                  <form onSubmit={(e) => void publishProof(e)} className="space-y-3 rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
                    <h3 className="text-lg font-black text-[var(--theme-text)]">Publish Winner Prize Proof</h3>
                    <input value={winnerName} onChange={(e) => setWinnerName(e.target.value)} required placeholder="Winner Name" className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                    <input value={winnerCode} onChange={(e) => setWinnerCode(e.target.value)} placeholder="Winner ID (e.g. FCA-P-000004)" className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                    <input value={finalScore} onChange={(e) => setFinalScore(e.target.value)} placeholder="Final Score (e.g. 3–1)" className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                    <input value={prizeRefId} onChange={(e) => setPrizeRefId(e.target.value)} required placeholder="Masked Delivery Ref ID (e.g. SP-2026-0419)" className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                    <button type="submit" disabled={busy} className="min-h-11 w-full rounded-xl bg-[#D9B977] text-sm font-bold text-[#0C1722] disabled:opacity-50">
                      Mark Proof Verified
                    </button>
                  </form>

                  <form onSubmit={(e) => void sendBroadcast(e)} className="space-y-3 rounded-[20px] border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
                    <h3 className="text-lg font-black text-[var(--theme-text)]">Broadcast Event Alert</h3>
                    <select value={alertAudience} onChange={(e) => setAlertAudience(e.target.value as 'ALL_OPT_IN' | 'REGISTERED_ONLY' | 'ALL_ACTIVE')} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm">
                      <option value="ALL_OPT_IN">Opted-In Next Cup ({selected.alertOptInCount ?? 0})</option>
                      <option value="REGISTERED_ONLY">Registered Players ({selected.slotsFilled + selected.waitlistCount})</option>
                      <option value="ALL_ACTIVE">All Active Users</option>
                    </select>
                    <input value={alertTitle} onChange={(e) => setAlertTitle(e.target.value)} required maxLength={90} className="theme-input min-h-11 w-full rounded-xl border px-3 text-sm" />
                    <textarea value={alertMessage} onChange={(e) => setAlertMessage(e.target.value)} required maxLength={220} rows={2} className="theme-input w-full rounded-xl border px-3 py-2 text-sm" />
                    <button type="submit" disabled={busy} className="min-h-11 w-full rounded-xl bg-[#0C1722] text-sm font-bold text-[#D9B977] disabled:opacity-50">
                      Send Alert
                    </button>
                  </form>
                </div>
              </>
            ) : null}
          </section>
        )}
      </div>
    </AppShell>
  );
}
