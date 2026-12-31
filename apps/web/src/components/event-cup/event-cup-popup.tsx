'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import {
  resolveEventTheme,
  type EventCampaignSummary,
} from './event-cup-theme';

function todayKeyIst(): string {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function EventCupPopup({ showHomeBanner = false }: { showHomeBanner?: boolean } = {}) {
  const [campaign, setCampaign] = useState<EventCampaignSummary | null>(null);
  const [myEntry, setMyEntry] = useState<{
    status: string;
    slotNumber: number | null;
    waitlistOrder: number | null;
  } | null>(null);
  const [open, setOpen] = useState(false);
  const [dontShowToday, setDontShowToday] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void authenticatedRequest<{
      success: true;
      data: {
        campaign: EventCampaignSummary | null;
        myEntry?: { status: string; slotNumber: number | null; waitlistOrder: number | null } | null;
      };
    }>('/event-cup/active/me', { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        const c = res.data.campaign;
        if (!c || !['OPEN', 'LIVE', 'COMPLETED'].includes(c.status)) return;
        setCampaign(c);
        setMyEntry(res.data.myEntry ?? null);
        if (!c.popup.enabled || !['OPEN', 'LIVE'].includes(c.status)) return;
        const storageKey = `fcarena:event-popup:${c.id}:v${c.popup.version}`;
        try {
          if (
            window.localStorage.getItem(storageKey) === todayKeyIst() ||
            window.sessionStorage.getItem(storageKey) === 'SESSION'
          ) {
            return;
          }
        } catch {
          // Ignore storage errors in restricted WebViews.
        }
        setOpen(true);
      })
      .catch(() => {
        // Silent fail: popup/banner must never disrupt normal dashboard usage.
      });
    return () => controller.abort();
  }, []);

  if (!campaign) return null;

  const theme = resolveEventTheme(campaign.theme);
  const pct =
    campaign.slotCap > 0
      ? Math.min(100, Math.round((campaign.slotsFilled / campaign.slotCap) * 100))
      : 0;
  const statusLabel =
    campaign.status === 'OPEN'
      ? campaign.isFull
        ? `FULL · ${campaign.waitlistCount} waiting`
        : `${campaign.slotsFilled}/${campaign.slotCap} · ${campaign.slotsLeft} left`
      : campaign.status === 'LIVE'
        ? 'GROUP / KO LIVE'
        : 'PROOF VERIFIED';
  const entryBadge =
    myEntry?.status === 'CONFIRMED'
      ? `Slot #${myEntry.slotNumber ?? '—'}`
      : myEntry?.status === 'WAITLISTED'
        ? `Waitlist #${myEntry.waitlistOrder ?? '—'}`
        : null;

  const banner = showHomeBanner ? (
    <Link
      href={`/event-cup?slug=${encodeURIComponent(campaign.slug)}`}
      aria-label={`Open Official Event Cup: ${campaign.name}`}
      className="block rounded-[20px] border border-[#D9B977]/45 p-4 shadow-lg transition hover:border-[#D9B977]/75"
      style={{
        background: `radial-gradient(circle at 90% 15%, ${theme.glow}, transparent 48%), linear-gradient(135deg, ${theme.bg1} 0%, ${theme.bg2} 65%, #070C12 100%)`,
        color: '#F3F6F5',
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="rounded-full border border-[#D9B977]/45 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em]"
              style={{ backgroundColor: 'rgba(217,185,119,0.14)', color: '#D9B977' }}
            >
              Official FC ARENA Event
            </span>
            <span
              className="rounded-full border border-emerald-400/35 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em]"
              style={{ backgroundColor: 'rgba(16,185,129,0.16)', color: '#A7F3D0' }}
            >
              Free Entry
            </span>
            {entryBadge ? (
              <span
                className="rounded-full border border-white/25 px-2 py-0.5 text-[10px] font-bold tabular-nums"
                style={{ backgroundColor: 'rgba(255,255,255,0.1)', color: '#FFFFFF' }}
              >
                {entryBadge}
              </span>
            ) : null}
          </div>
          <h2 className="mt-1.5 text-lg font-black leading-tight [overflow-wrap:anywhere]" style={{ color: '#FFFFFF' }}>
            {campaign.name}
          </h2>
          <p className="mt-0.5 text-xs tabular-nums" style={{ color: '#CBD5E1' }}>
            {statusLabel} · Prize: {campaign.prizes.first}
          </p>
        </div>
        <span
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl px-4 text-xs font-extrabold"
          style={{ backgroundColor: '#D9B977', color: '#0C1722' }}
        >
          {entryBadge
            ? 'Open Event →'
            : campaign.status === 'OPEN'
              ? campaign.isFull
                ? 'Join Waitlist →'
                : 'Register Free →'
              : 'View Event →'}
        </span>
      </div>
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
        <div
          className="h-full rounded-full"
          style={{
            width: `${pct}%`,
            background: `linear-gradient(90deg, ${theme.accent}, ${theme.gold})`,
          }}
        />
      </div>
    </Link>
  ) : null;

  if (!open) return banner;

  function dismiss(permanentToday = dontShowToday) {
    if (campaign) {
      const storageKey = `fcarena:event-popup:${campaign.id}:v${campaign.popup.version}`;
      try {
        if (permanentToday) {
          window.localStorage.setItem(storageKey, todayKeyIst());
        } else {
          window.sessionStorage.setItem(storageKey, 'SESSION');
        }
      } catch {
        // Ignore storage errors.
      }
    }
    setOpen(false);
  }

  return (
    <>
      {banner}
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-cup-popup-title"
      >
      <div
        className="relative w-full max-w-sm overflow-hidden rounded-[20px] border border-[#D9B977]/45 p-5 text-[#F3F6F5] shadow-2xl"
        style={{
          background: `radial-gradient(circle at 80% 10%, ${theme.glow}, transparent 48%), linear-gradient(160deg, ${theme.bg1} 0%, ${theme.bg2} 62%, #070C12 100%)`,
        }}
      >
        <button
          type="button"
          onClick={() => dismiss(dontShowToday)}
          aria-label="Close Event Cup popup"
          className="absolute right-3 top-3 inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/8 text-lg font-bold text-white transition hover:bg-white/20"
        >
          ×
        </button>

        <div className="pr-10">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D9B977]/40 bg-[#D9B977]/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#D9B977]">
            Monthly Event Cup · Free Entry
          </span>
          <h2 id="event-cup-popup-title" className="mt-3 text-2xl font-black leading-tight [overflow-wrap:anywhere]" style={{ color: '#FFFFFF' }}>
            {campaign.name}
          </h2>
          <p className="mt-1 text-xs" style={{ color: '#CBD5E1' }}>
            {campaign.editionLabel} · {campaign.slotCap} Solo Slots · 4-Player Groups
          </p>
        </div>

        <div className="mt-4 rounded-xl border border-white/12 bg-white/6 p-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#E2E8F0]">Slots Filled</span>
            <span className="font-bold tabular-nums text-[#D9B977]">
              {campaign.slotsFilled} / {campaign.slotCap} · {campaign.slotsLeft} left
            </span>
          </div>
          <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-white/12">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${pct}%`,
                background: `linear-gradient(90deg, ${theme.accent}, ${theme.gold})`,
              }}
            />
          </div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-1.5 text-center text-[11px]">
          <div className="rounded-xl border border-[#D9B977]/30 bg-black/25 px-1.5 py-2">
            <p className="font-bold text-[#D9B977]">1st</p>
            <p className="mt-0.5 line-clamp-2 text-[#E2E8F0]">{campaign.prizes.first}</p>
          </div>
          <div className="rounded-xl border border-white/12 bg-black/25 px-1.5 py-2">
            <p className="font-bold text-[#CBD5E1]">2nd</p>
            <p className="mt-0.5 line-clamp-2 text-[#E2E8F0]">{campaign.prizes.second}</p>
          </div>
          <div className="rounded-xl border border-white/12 bg-black/25 px-1.5 py-2">
            <p className="font-bold text-[#CBD5E1]">Top Ref</p>
            <p className="mt-0.5 line-clamp-2 text-[#E2E8F0]">{campaign.prizes.topReferrer}</p>
          </div>
        </div>

        <Link
          href={`/event-cup?slug=${encodeURIComponent(campaign.slug)}`}
          onClick={() => dismiss(true)}
          className="mt-4 flex min-h-11 w-full items-center justify-center rounded-xl bg-[#D9B977] px-4 text-sm font-bold text-[#0C1722] transition hover:bg-[#E7CC92]"
        >
          {campaign.status === 'OPEN'
            ? campaign.isFull
              ? 'Join Free Waitlist →'
              : 'Join Free Slot →'
            : 'Open Event Cup Hub →'}
        </Link>

        <div className="mt-3 flex items-center justify-between gap-2 text-xs text-[#B9C7D5]">
          <label className="inline-flex min-h-9 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={dontShowToday}
              onChange={(e) => setDontShowToday(e.target.checked)}
              className="h-4 w-4 accent-[#D9B977]"
            />
            <span>Don&apos;t show today</span>
          </label>
          <button
            type="button"
            onClick={() => dismiss(true)}
            className="min-h-9 px-2 font-semibold underline-offset-2 hover:underline"
            style={{ color: '#E2E8F0' }}
          >
            Maybe later
          </button>
        </div>

        <p className="mt-2 text-[10px] leading-snug text-[#94A3B8]">
          {campaign.disclaimerText}
        </p>
      </div>
    </div>
    </>
  );
}
