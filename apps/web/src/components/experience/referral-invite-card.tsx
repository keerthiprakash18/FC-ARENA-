'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { FcPanel } from '@/components/fc/fc-ui';
import { authenticatedRequest } from '@/lib/auth-client';
import { trackGrowthEvent } from '@/lib/growth-attribution';

interface ReferralSummary {
  referralCode: string | null;
  shareUrl: string | null;
  publicProfileUrl?: string | null;
  totalReferred: number;
  rewardedCount: number;
  coinsEarned: number;
  bonusPerReferral: number;
  welcomeBonus: number;
  referrals: Array<{
    displayName: string;
    playerCode: string | null;
    joinedAt: string;
    status: 'REWARDED' | 'PENDING';
    coins: number;
  }>;
}

export function ReferralInviteCard() {
  const [data, setData] = useState<ReferralSummary | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void authenticatedRequest<{ data: ReferralSummary }>('/experience/referrals/me', {
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) setData(res.data);
      })
      .catch(() => {
        // Optional card stays hidden when unavailable.
      });
    return () => controller.abort();
  }, []);

  if (!data?.referralCode || !data.shareUrl) {
    return null;
  }

  async function copyInvite() {
    if (!data?.shareUrl) return;
    try {
      await navigator.clipboard.writeText(data.shareUrl);
      trackGrowthEvent('REFERRAL_LINK_COPY', '/profile');
      setNotice('Invite link copied! Share it on Discord, WhatsApp, or Instagram.');
      window.setTimeout(() => setNotice(''), 2500);
    } catch {
      setNotice('Could not copy automatically. Copy your referral code instead.');
    }
  }

  async function shareInvite() {
    if (!data?.shareUrl) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: 'Join me on FC ARENA',
          text: `Join my EA FC Mobile community on FC ARENA and claim ${data.welcomeBonus} welcome Arena Coins!`,
          url: data.shareUrl,
        });
        trackGrowthEvent('SHARE_CARD_SHARE', '/profile');
        return;
      }
      await copyInvite();
    } catch {
      // User dismissed share sheet.
    }
  }

  return (
    <FcPanel className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--theme-primary)]">
            INVITE &amp; EARN
          </p>
          <h2 className="theme-text mt-1 text-lg font-bold">
            Invite friends, earn {data.bonusPerReferral} Arena Coins each
          </h2>
          <p className="theme-secondary-text mt-1 text-sm">
            Your friends get {data.welcomeBonus} welcome Arena Coins when they join with your link.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void shareInvite()}
            className="min-h-10 rounded-xl bg-[#7dd3fc] px-4 text-xs font-bold text-[#050c14] hover:bg-[#bae6fd]"
          >
            Share Invite
          </button>
          <button
            type="button"
            onClick={() => void copyInvite()}
            className="theme-secondary-button min-h-10 rounded-xl border px-4 text-xs font-bold"
          >
            Copy Link
          </button>
          {data.publicProfileUrl ? (
            <Link
              href={`/public/players/${encodeURIComponent(data.referralCode)}`}
              className="theme-secondary-button inline-flex min-h-10 items-center rounded-xl border px-4 text-xs font-bold"
            >
              Public Card
            </Link>
          ) : null}
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
          <p className="theme-muted text-[11px] font-bold uppercase tracking-[0.14em]">Your code</p>
          <p className="theme-text mt-1 font-mono text-base font-black">{data.referralCode}</p>
        </div>
        <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
          <p className="theme-muted text-[11px] font-bold uppercase tracking-[0.14em]">Friends joined</p>
          <p className="theme-text mt-1 text-base font-black">{data.totalReferred}</p>
        </div>
        <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
          <p className="theme-muted text-[11px] font-bold uppercase tracking-[0.14em]">Coins earned</p>
          <p className="mt-1 text-base font-black text-[var(--theme-primary)]">{data.coinsEarned}</p>
        </div>
      </div>

      {notice ? (
        <p className="mt-3 text-xs font-semibold text-[var(--theme-success)]" role="status">
          {notice}
        </p>
      ) : null}
    </FcPanel>
  );
}
