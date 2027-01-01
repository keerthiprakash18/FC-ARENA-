'use client';

import { useEffect, useState } from 'react';
import { CardDownloadReady } from '@/components/experience/card-download-ready';
import { prepareCardDownload, type CardDownload } from '@/lib/card-download';
import { copyToClipboard } from '@/lib/clipboard';
import {
  renderEventCupCardBlob,
  type EventCupCardData,
} from '@/lib/event-cup-cards';

export function EventCupCardModal({
  card,
  onClose,
}: {
  card: EventCupCardData;
  onClose: () => void;
}) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [busy, setBusy] = useState(true);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadTicket, setDownloadTicket] = useState<CardDownload | null>(null);
  const [status, setStatus] = useState('');

  const filename = `fc-arena-${card.kind.toLowerCase()}-${card.playerCode.toLowerCase()}.png`;

  useEffect(() => {
    let active = true;
    let url = '';
    setBusy(true);
    setStatus('');
    setDownloadTicket(null);

    void renderEventCupCardBlob(card)
      .then((nextBlob) => {
        if (!active) return;
        url = URL.createObjectURL(nextBlob);
        setBlob(nextBlob);
        setPreviewUrl(url);
      })
      .catch(() => {
        if (active) setStatus('Could not render card image. Please retry.');
      })
      .finally(() => {
        if (active) setBusy(false);
      });

    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [card]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function handleSavePng() {
    if (!blob || !previewUrl || downloadBusy) return;
    const isAndroid =
      typeof navigator !== 'undefined' && /FC-Arena-Android\//i.test(navigator.userAgent);
    if (isAndroid) {
      setDownloadBusy(true);
      setStatus('');
      try {
        // Uses existing 5-min signed PlayerCardExportService on api.fcarena.in (real PNG download!).
        const prepared = await prepareCardDownload(blob, filename);
        setDownloadTicket(prepared);
        setStatus('PNG ready! Tap Save PNG ↓ below to save cleanly on Android.');
      } catch (err) {
        setStatus(
          err instanceof Error
            ? err.message
            : 'Sign in inside the app to prepare a direct Android PNG download.',
        );
      } finally {
        setDownloadBusy(false);
      }
      return;
    }

    const link = document.createElement('a');
    link.href = previewUrl;
    link.download = filename;
    link.click();
    setStatus('4:5 PNG saved.');
  }

  async function handleSharePng() {
    if (!blob) return;
    const file = new File([blob], filename, { type: 'image/png' });
    try {
      if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `${card.tournamentName} · FC ARENA` });
        setStatus('PNG card shared.');
        return;
      }
      // Never fall back to sharing a website link when the user tapped Share PNG!
      await handleSavePng();
    } catch {
      // User dismissed share sheet.
    }
  }

  async function handleCopyInvite() {
    const ok = await copyToClipboard(card.shareUrl);
    setStatus(ok ? 'Invite link copied.' : 'Could not copy automatically.');
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Event Cup 4:5 PNG card preview"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-auto max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-[20px] border border-[#D9B977]/35 bg-[#0C1722] p-5 text-[#F3F6F5] shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#D9B977]">
              4:5 PNG · 1080×1350
            </p>
            <h2 className="mt-0.5 text-lg font-bold text-white">
              {card.kind === 'CHAMPION'
                ? 'Champion Proof Card'
                : card.kind === 'SEMI_FINAL'
                  ? 'Knockout Hype Card'
                  : 'Event Cup Entry Pass'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-xl border border-white/15 px-3 text-sm font-semibold text-[#CBD5E1] hover:border-white/40"
          >
            Close
          </button>
        </div>

        <div className="mt-4 flex justify-center overflow-hidden rounded-2xl border border-white/10 bg-[#060D16] p-2">
          {busy ? (
            <p className="py-16 text-sm text-[#B9C7D5]">Generating verified 4:5 PNG…</p>
          ) : previewUrl ? (
            <img
              src={previewUrl}
              alt={`${card.displayName} ${card.kind} card`}
              className="max-h-[48vh] w-auto rounded-xl object-contain"
            />
          ) : (
            <p className="py-16 text-sm text-rose-300">Preview unavailable.</p>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!blob || downloadBusy}
            onClick={() => void handleSavePng()}
            className="min-h-11 rounded-xl bg-[#D9B977] px-4 text-sm font-bold text-[#0C1722] transition hover:bg-[#E7CC92] disabled:opacity-50"
          >
            {downloadBusy ? 'Preparing…' : 'Save PNG ↓'}
          </button>
          <button
            type="button"
            disabled={!blob || downloadBusy}
            onClick={() => void handleSharePng()}
            className="min-h-11 rounded-xl border border-[#D9B977]/45 px-4 text-sm font-semibold text-[#F3F6F5] transition hover:bg-white/10 disabled:opacity-50"
          >
            Share Image
          </button>
        </div>

        {downloadTicket ? (
          <div className="mt-3">
            <CardDownloadReady card={downloadTicket} previewUrl={previewUrl} hidePreview />
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => void handleCopyInvite()}
          className="mt-2 min-h-11 w-full rounded-xl border border-white/15 px-4 text-xs font-semibold text-[#CBD5E1] transition hover:border-white/35"
        >
          Copy Invite Link Separately
        </button>

        {status ? (
          <p className="mt-2.5 text-center text-xs font-medium text-[#D9B977]" role="status">
            {status}
          </p>
        ) : null}
      </div>
    </div>
  );
}
