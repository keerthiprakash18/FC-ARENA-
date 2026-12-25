'use client';

import Link from 'next/link';
import { useState } from 'react';
import { FcPanel } from '@/components/fc/fc-ui';
import { trackGrowthEvent } from '@/lib/growth-attribution';

export function AdminPromoKit({
  tournamentId,
  tournamentCode,
  tournamentName,
  leagueName,
  approvedEntries,
  maxEntries,
  mode,
  visibility,
}: {
  tournamentId: string;
  tournamentCode: string;
  tournamentName: string;
  leagueName: string;
  approvedEntries: number;
  maxEntries: number;
  mode: string;
  visibility: string;
}) {
  const [notice, setNotice] = useState('');
  const publicUrl = `https://fcarena.in/public/tournaments/${encodeURIComponent(tournamentCode)}`;

  const announcementText = [
    `🏆 ${tournamentName} — ${leagueName}`,
    `Format: ${mode} · Slots: ${approvedEntries}/${maxEntries}`,
    `Verified results, live standings & playoff brackets on FC ARENA.`,
    `Follow or join: ${publicUrl}`,
    `Play on Android: https://play.google.com/store/apps/details?id=in.fcarena.app`,
  ].join('\n');

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      trackGrowthEvent('PROMO_COPY', `/tournaments/${tournamentId}`);
      setNotice(label);
      window.setTimeout(() => setNotice(''), 2200);
    } catch {
      setNotice('Could not copy automatically. Please copy manually.');
    }
  }

  return (
    <FcPanel className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#e5c77f]">
            ADMIN PROMO KIT
          </p>
          <h2 className="theme-text mt-1 text-lg font-bold">Share this tournament</h2>
          <p className="theme-secondary-text mt-1 text-sm">
            {visibility === 'PUBLIC'
              ? 'Copy a ready-made announcement for Discord, WhatsApp, or Telegram, or download matchday posters.'
              : 'Set tournament visibility to Public in Settings so anyone can view the live link without signing in.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void copyText(announcementText, 'Announcement copied for Discord / WhatsApp / Telegram.')}
            className="min-h-10 rounded-xl bg-[#e5c77f] px-4 text-xs font-bold text-[#050c14] hover:bg-[#f5d77a]"
          >
            Copy Announcement
          </button>
          <button
            type="button"
            onClick={() => void copyText(publicUrl, 'Public tournament link copied.')}
            className="theme-secondary-button min-h-10 rounded-xl border px-4 text-xs font-bold"
          >
            Copy Public Link
          </button>
          <Link
            href={`/tournaments/${tournamentId}/poster`}
            className="theme-secondary-button inline-flex min-h-10 items-center rounded-xl border px-4 text-xs font-bold"
          >
            Open Poster Studio
          </Link>
        </div>
      </div>

      {notice ? (
        <p className="mt-3 text-xs font-semibold text-emerald-400" role="status">
          {notice}
        </p>
      ) : null}
    </FcPanel>
  );
}
