'use client';

import Link from 'next/link';
import { FcIcon } from '@/components/fc/fc-icons';

const GUIDE_STEPS = [
  {
    step: '1',
    title: 'Setup (10 seconds)',
    detail: 'Pick a name, choose Solo / Duo / Team, pick League / Knockout / Groups + KO, and tap how many players. Private until you start.',
  },
  {
    step: '2',
    title: 'Add players or share invite link',
    detail: 'For Solo, tick players directly (no spin wheel). For Duo, add pairs, import a list, or use the live Spin Wheel. Or share the WhatsApp invite link so players join themselves.',
  },
  {
    step: '3',
    title: 'Tap Start Tournament',
    detail: 'One button automatically generates the match schedule and makes the tournament live. You can also preview matches before starting.',
  },
  {
    step: '4',
    title: 'Set Matchday dates',
    detail: 'Open Fixtures and pick your start date. Each matchday gets a clean calendar date automatically (no confusing match timings).',
  },
  {
    step: '5',
    title: 'Verify results & track awards',
    detail: 'Players submit scores in Match Room and admins confirm or resolve disputes. Standings, Golden Boot, Golden Glove & Fantasy update automatically.',
  },
] as const;

const MODE_GUIDE = [
  {
    mode: 'Solo',
    badge: '1 player',
    note: 'Direct player selection. No spin wheel.',
  },
  {
    mode: 'Duo',
    badge: '2 players / team',
    note: 'Fixed pairs, import list, or live Spin Wheel draw.',
  },
  {
    mode: 'Team',
    badge: '3–11 players / squad',
    note: 'Squad roster & captain setup. No spin wheel.',
  },
] as const;

interface AdminTournamentGuideProps {
  defaultOpen?: boolean;
  showCta?: boolean;
  ctaHref?: string;
  compact?: boolean;
}

export function AdminTournamentGuide({
  defaultOpen = false,
  showCta = false,
  ctaHref = '/tournaments/studio',
  compact = false,
}: AdminTournamentGuideProps) {
  const body = (
    <div className={compact ? 'mt-3 space-y-3' : 'space-y-4'}>
      <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-medium leading-relaxed text-emerald-700 dark:text-emerald-200">
        Safe for new admins: every tournament starts as a <strong>private draft</strong>. Players cannot see it until you tap <strong>Start Tournament</strong> in Step 3.
      </p>

      <div className="grid gap-2 sm:grid-cols-3">
        {MODE_GUIDE.map((item) => (
          <div
            key={item.mode}
            className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)]/70 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <strong className="theme-text text-sm">{item.mode}</strong>
              <span className="theme-secondary-text rounded-full border border-[var(--theme-border)] px-2 py-0.5 text-[10px] font-semibold">
                {item.badge}
              </span>
            </div>
            <p className="theme-secondary-text mt-1 text-xs leading-relaxed">
              {item.note}
            </p>
          </div>
        ))}
      </div>

      <ol className="grid gap-2.5">
        {GUIDE_STEPS.map((item) => (
          <li
            key={item.step}
            className="flex items-start gap-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-surface)]/80 p-3"
          >
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--theme-primary)] text-xs font-black text-slate-950"
            >
              {item.step}
            </span>
            <div className="min-w-0">
              <p className="theme-text text-sm font-bold">{item.title}</p>
              <p className="theme-secondary-text mt-0.5 text-xs leading-relaxed">
                {item.detail}
              </p>
            </div>
          </li>
        ))}
      </ol>

      {showCta ? (
        <div className="pt-1">
          <Link
            href={ctaHref}
            className="theme-primary-button inline-flex min-h-11 items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
          >
            <FcIcon name="tournament" size={16} />
            Open Tournament Studio
          </Link>
        </div>
      ) : null}
    </div>
  );

  if (compact) {
    return (
      <details
        open={defaultOpen || undefined}
        className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)]/75 px-4 py-3"
      >
        <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold theme-text">
          <span className="inline-flex items-center gap-2">
            <FcIcon name="help" size={16} />
            New admin? Quick tournament guide
          </span>
          <span className="theme-secondary-text text-xs font-semibold">5 easy steps</span>
        </summary>
        {body}
      </details>
    );
  }

  return (
    <section
      aria-label="New admin tournament guide"
      className="theme-panel rounded-2xl border p-4 sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FcIcon name="help" size={18} />
          <h2 className="theme-text text-base font-black sm:text-lg">
            Admin Guide: Create &amp; Run a Tournament
          </h2>
        </div>
        <span className="theme-secondary-text rounded-full border border-[var(--theme-border)] px-2.5 py-0.5 text-[11px] font-semibold">
          Beginner friendly
        </span>
      </div>
      {body}
    </section>
  );
}
