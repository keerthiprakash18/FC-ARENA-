'use client';

import Link from 'next/link';
import { useState } from 'react';
import { FcPanel } from '@/components/fc/fc-ui';
import { copyToClipboard } from '@/lib/clipboard';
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
  const isPublic = visibility === 'PUBLIC';
  const publicUrl = `https://fcarena.in/public/tournaments/${encodeURIComponent(tournamentCode)}`;

  const announcementText = isPublic
    ? [
        `🏆 ${tournamentName} — ${leagueName}`,
        `Format: ${mode} · Slots: ${approvedEntries}/${maxEntries}`,
        `Verified results, live standings & playoff brackets on FC ARENA.`,
        `Follow or join: ${publicUrl}`,
        `Play on Android: https://play.google.com/store/apps/details?id=in.fcarena.app`,
      ].join('\n')
    : [
        `🏆 ${tournamentName} — ${leagueName}`,
        `Format: ${mode} · Slots: ${approvedEntries}/${maxEntries}`,
        `Visibility: ${visibility === 'PRIVATE' ? 'Private (invite/admin only)' : 'League members only'}.`,
      ].join('\n');

  async function copyText(text: string, label: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      trackGrowthEvent('PROMO_COPY', `/tournaments/${tournamentId}`);
      setNotice(label);
      window.setTimeout(() => setNotice(''), 2200);
    } else {
      setNotice('Could not copy automatically. Please copy manually.');
    }
  }

  return (
    <FcPanel className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#7dd3fc]">
            ADMIN PROMO KIT
          </p>
          <h2 className="theme-text mt-1 text-lg font-bold">Share this tournament</h2>
          <p className="theme-secondary-text mt-1 text-sm">
            {isPublic
              ? 'Copy a ready-made announcement for Discord, WhatsApp, or Telegram, or download matchday posters.'
              : visibility === 'PRIVATE'
                ? 'This tournament is Private. Public links are disabled until you change Visibility to Public in Setup.'
                : 'This tournament is League-only. Public links are disabled until you change Visibility to Public in Setup.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void copyText(announcementText, 'Announcement copied.')}
            className="min-h-10 rounded-xl bg-[#38bdf8] px-4 text-xs font-bold text-[#050c14] hover:bg-[#7dd3fc]"
          >
            Copy Announcement
          </button>
          {isPublic ? (
            <button
              type="button"
              onClick={() => void copyText(publicUrl, 'Public tournament link copied.')}
              className="theme-secondary-button min-h-10 rounded-xl border px-4 text-xs font-bold"
            >
              Copy Public Link
            </button>
          ) : null}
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
