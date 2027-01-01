'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import { claimAutoPopupSlot } from '@/lib/popup-coordinator';
import {
  formatIstShort,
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
        setOpen(claimAutoPopupSlot('event-cup'));
      })
      .catch(() => {
        // Silent fail: popup/banner must never disrupt normal dashboard usage.
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!open || !campaign) return;
    const storageKey = `fcarena:event-popup:${campaign.id}:v${campaign.popup.version}`;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      try {
        if (dontShowToday) {
          window.localStorage.setItem(storageKey, todayKeyIst());
        } else {
          window.sessionStorage.setItem(storageKey, 'SESSION');
        }
      } catch {
        // Ignore storage errors.
      }
      setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, campaign, dontShowToday]);

  if (!campaign) return null;

  const theme = resolveEventTheme(campaign.theme);
  const pct =
    campaign.slotCap > 0
      ? Math.min(100, Math.round((campaign.slotsFilled / campaign.slotCap) * 100))
      : 0;
  const statusLabel =
    campaign.status === 'OPEN'
      ? campaign.isFull
        ? `Full · ${campaign.waitlistCount} waiting`
        : `${campaign.slotsFilled}/${campaign.slotCap} · ${campaign.slotsLeft} left`
      : campaign.status === 'LIVE'
        ? 'Live Matches'
        : 'Proof Verified';
  const entryBadge =
    myEntry?.status === 'CONFIRMED'
      ? `Slot #${myEntry.slotNumber ?? '—'}`
      : myEntry?.status === 'WAITLISTED'
        ? `WL #${myEntry.waitlistOrder ?? '—'}`
        : null;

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

  const banner = showHomeBanner ? (
    <Link
      href={`/event-cup?slug=${encodeURIComponent(campaign.slug)}`}
      aria-label={`Open Official Event Cup: ${campaign.name}`}
      className="relative block overflow-hidden rounded-[20px] border border-[#D9B977]/45 shadow-lg transition hover:border-[#D9B977]/80"
      style={{
        backgroundColor: '#070C12',
        color: '#F3F6F5',
      }}
    >
      {/* Ambient poster backdrop fading into obsidian */}
      <img
        src="/brand/event-cup-trophy-v1.webp"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-[78%_center] opacity-30"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: `linear-gradient(90deg, #070C12 0%, rgba(7,12,18,0.88) 54%, rgba(7,12,18,0.52) 100%)`,
        }}
      />

      <div className="relative flex items-center gap-3 p-3.5">
        <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-2xl border border-[#D9B977]/50 bg-[#0C1722] shadow-md">
          <img
            src="/brand/event-cup-crest-v1.webp"
            alt=""
            className="h-full w-full object-cover"
          />
          {campaign.status !== 'COMPLETED' ? (
            <span
              className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border border-[#070C12] bg-emerald-400"
              aria-hidden="true"
            />
          ) : null}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="text-[10px] font-extrabold uppercase tracking-[0.12em]"
              style={{ color: '#D9B977' }}
            >
              Official Event · Free
            </span>
            {entryBadge ? (
              <span
                className="rounded-full border border-emerald-400/40 px-1.5 py-0.5 text-[10px] font-bold tabular-nums"
                style={{ backgroundColor: 'rgba(16,185,129,0.2)', color: '#A7F3D0' }}
              >
                {entryBadge}
              </span>
            ) : null}
          </div>
          <h2
            className="mt-0.5 truncate text-[15px] font-black leading-tight"
            style={{ color: '#FFFFFF' }}
          >
            {campaign.name}
          </h2>
          <p className="mt-0.5 truncate text-[11px] font-medium tabular-nums" style={{ color: '#CBD5E1' }}>
            {campaign.startAt ? `Starts ${formatIstShort(campaign.startAt)} · ` : ''}
            {statusLabel} · {campaign.prizes.first}
          </p>
        </div>

        <span
          className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-full px-3.5 text-xs font-extrabold shadow-sm"
          style={{
            background: `linear-gradient(135deg, #E9CB89 0%, #C99F52 100%)`,
            color: '#0B141E',
          }}
        >
          {entryBadge
            ? 'Open'
            : campaign.status === 'OPEN'
              ? campaign.isFull
                ? 'Waitlist'
                : 'Join'
              : 'View'}
          <span className="ml-1" aria-hidden="true">→</span>
        </span>
      </div>

      {/* Slim flush bottom progress hairline */}
      <div className="relative h-[3px] w-full bg-white/10">
        <div
          className="h-full"
          style={{
            width: `${pct}%`,
            background: `linear-gradient(90deg, ${theme.accent}, ${theme.gold})`,
          }}
        />
      </div>
    </Link>
  ) : null;

  if (!open) return banner;

  return (
    <>
      {banner}
      <div
        className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-cup-popup-title"
        onClick={(e) => {
          if (e.target === e.currentTarget) dismiss(dontShowToday);
        }}
      >
        <div
          className="relative my-auto max-h-[92dvh] w-full max-w-[360px] overflow-y-auto rounded-[24px] border border-[#D9B977]/50 shadow-2xl"
          style={{ backgroundColor: '#070C12', color: '#F3F6F5' }}
        >
          {/* Full-bleed Event Poster Header */}
          <div className="relative h-48 w-full overflow-hidden">
            <img
              src="/brand/event-cup-trophy-v1.webp"
              alt="Championship Trophy"
              className="h-full w-full object-cover object-[72%_center]"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(7,12,18,0.22) 0%, rgba(7,12,18,0.45) 55%, #070C12 100%)',
              }}
            />
            <div
              aria-hidden="true"
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(90deg, rgba(7,12,18,0.82) 0%, rgba(7,12,18,0.28) 55%, transparent 100%)',
              }}
            />

            <button
              type="button"
              onClick={() => dismiss(dontShowToday)}
              aria-label="Close Event Cup popup"
              className="absolute right-3 top-3 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/45 text-lg font-bold backdrop-blur-sm transition hover:bg-black/70"
              style={{ color: '#FFFFFF' }}
            >
              ×
            </button>

            <div className="absolute inset-x-4 bottom-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-[#D9B977]/50 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] backdrop-blur-sm"
                style={{ backgroundColor: 'rgba(12,23,34,0.75)', color: '#D9B977' }}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                Official Event · Free Entry
              </span>
              <h2
                id="event-cup-popup-title"
                className="mt-1.5 max-w-[240px] text-[22px] font-black leading-[1.1] [overflow-wrap:anywhere]"
                style={{ color: '#FFFFFF' }}
              >
                {campaign.name}
              </h2>
              <p className="mt-0.5 text-[11px] font-medium" style={{ color: '#CBD5E1' }}>
                {campaign.editionLabel} · {campaign.slotCap} Slots · {campaign.formatLabel || 'Custom Format'}
              </p>
              {campaign.startAt || campaign.registrationDeadlineAt ? (
                <p
                  className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[#D9B977]/35 px-2 py-0.5 text-[10px] font-bold"
                  style={{ backgroundColor: 'rgba(12,23,34,0.8)', color: '#F0D38F' }}
                >
                  {campaign.startAt ? <span>Starts {formatIstShort(campaign.startAt)}</span> : null}
                  {campaign.startAt && campaign.registrationDeadlineAt ? <span>·</span> : null}
                  {campaign.registrationDeadlineAt ? (
                    <span style={{ color: '#CBD5E1' }}>Reg closes {formatIstShort(campaign.registrationDeadlineAt)}</span>
                  ) : null}
                </p>
              ) : null}
            </div>
          </div>

          <div className="px-4 pb-4 pt-2">
            {/* Compact Slot Gauge */}
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold" style={{ color: '#CBD5E1' }}>
                {campaign.status === 'LIVE'
                  ? 'Tournament Status'
                  : campaign.isFull
                    ? 'Registration Full'
                    : 'Slots Filled'}
              </span>
              <span className="font-extrabold tabular-nums" style={{ color: '#D9B977' }}>
                {campaign.status === 'LIVE'
                  ? `Live · ${campaign.slotsFilled} / ${campaign.slotCap}`
                  : campaign.isFull
                    ? `Waitlist · ${campaign.waitlistCount} waiting`
                    : `${campaign.slotsFilled} / ${campaign.slotCap} · ${campaign.slotsLeft} left`}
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

            {/* Elevated 3-Column Champion Podium */}
            <div className="mt-4 grid grid-cols-3 items-end gap-2">
              <div className="flex min-h-[70px] flex-col justify-between rounded-2xl border border-white/12 bg-white/5 p-2.5 text-center">
                <p className="text-[10px] font-extrabold uppercase tracking-wider" style={{ color: '#94A3B8' }}>
                  2nd
                </p>
                <p className="mt-1 text-[11px] font-bold leading-tight [overflow-wrap:anywhere]" style={{ color: '#F1F5F9' }}>
                  {campaign.prizes.second}
                </p>
              </div>
              <div
                className="flex min-h-[86px] flex-col justify-between rounded-2xl border border-[#D9B977]/65 p-2.5 text-center shadow-lg"
                style={{
                  background: 'linear-gradient(180deg, rgba(217,185,119,0.22) 0%, rgba(12,23,34,0.95) 100%)',
                }}
              >
                <p className="text-[10px] font-extrabold uppercase tracking-wider" style={{ color: '#F0D38F' }}>
                  ♛ 1st
                </p>
                <p className="mt-1 text-xs font-black leading-tight [overflow-wrap:anywhere]" style={{ color: '#FFFFFF' }}>
                  {campaign.prizes.first}
                </p>
              </div>
              <div className="flex min-h-[70px] flex-col justify-between rounded-2xl border border-white/12 bg-white/5 p-2.5 text-center">
                <p className="text-[10px] font-extrabold uppercase tracking-wider" style={{ color: '#94A3B8' }}>
                  Top Ref
                </p>
                <p className="mt-1 text-[10px] font-bold leading-tight [overflow-wrap:anywhere]" style={{ color: '#F1F5F9' }}>
                  {campaign.prizes.topReferrer}
                </p>
              </div>
            </div>

            <Link
              href={`/event-cup?slug=${encodeURIComponent(campaign.slug)}`}
              onClick={() => dismiss(dontShowToday)}
              className="mt-4 flex min-h-11 w-full items-center justify-center rounded-xl px-4 text-sm font-extrabold shadow-md transition hover:brightness-105"
              style={{
                background: 'linear-gradient(135deg, #F0D38F 0%, #C99F52 100%)',
                color: '#0B141E',
              }}
            >
              {campaign.status === 'OPEN'
                ? campaign.isFull
                  ? 'Join Free Waitlist →'
                  : 'Claim Free Slot →'
                : 'Open Event Cup →'}
            </Link>

            <div className="mt-2.5 flex items-center justify-between gap-2 text-xs" style={{ color: '#CBD5E1' }}>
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
                onClick={() => dismiss(dontShowToday)}
                className="min-h-9 px-2 font-semibold underline-offset-2 hover:underline"
                style={{ color: '#E2E8F0' }}
              >
                Maybe later
              </button>
            </div>

            <p className="mt-1.5 text-[10px] leading-snug" style={{ color: '#94A3B8' }}>
              {campaign.disclaimerText}
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
