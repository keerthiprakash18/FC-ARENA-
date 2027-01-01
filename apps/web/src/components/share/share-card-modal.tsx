'use client';

import { useEffect, useMemo, useState } from 'react';
import { CardDownloadReady } from '@/components/experience/card-download-ready';
import { prepareCardDownload, type CardDownload } from '@/lib/card-download';
import { copyToClipboard } from '@/lib/clipboard';
import { trackGrowthEvent } from '@/lib/growth-attribution';
import {
  renderShareCardBlob,
  type ShareCardAspect,
  type ShareCardSpec,
} from '@/lib/share-cards';

export function ShareCardModal({
  spec,
  filename,
  onClose,
}: {
  spec: ShareCardSpec;
  filename: string;
  onClose: () => void;
}) {
  const [aspect, setAspect] = useState<ShareCardAspect>('STORY');
  const [previewUrl, setPreviewUrl] = useState('');
  const [blob, setBlob] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(true);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadTicket, setDownloadTicket] = useState<CardDownload | null>(null);
  const [statusMessage, setStatusMessage] = useState('');

  const specKey = useMemo(() => JSON.stringify(spec), [spec]);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    setBusy(true);
    setStatusMessage('');
    setDownloadTicket(null);

    void renderShareCardBlob(JSON.parse(specKey) as ShareCardSpec, aspect)
      .then((nextBlob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(nextBlob);
        setBlob(nextBlob);
        setPreviewUrl(objectUrl);
      })
      .catch(() => {
        if (active) setStatusMessage('Could not generate the share card. Please try again.');
      })
      .finally(() => {
        if (active) setBusy(false);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [specKey, aspect]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function download() {
    if (!previewUrl || !blob || busy || downloadBusy) return;
    const isAndroidApp =
      typeof navigator !== 'undefined' && /FC-Arena-Android\//i.test(navigator.userAgent);
    const fullName = `${filename}-${aspect.toLowerCase()}.png`;
    if (isAndroidApp) {
      setDownloadBusy(true);
      setStatusMessage('');
      try {
        const prepared = await prepareCardDownload(blob, fullName);
        setDownloadTicket(prepared);
        trackGrowthEvent('SHARE_CARD_DOWNLOAD');
        setStatusMessage('PNG ready! Tap Save PNG ↓ below to download cleanly on Android.');
      } catch (err) {
        setStatusMessage(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to prepare Android PNG download right now. Please try again or use Copy Link.',
        );
      } finally {
        setDownloadBusy(false);
      }
      return;
    }
    const link = document.createElement('a');
    link.href = previewUrl;
    link.download = fullName;
    link.click();
    trackGrowthEvent('SHARE_CARD_DOWNLOAD');
    setStatusMessage('Poster downloaded.');
  }

  async function shareNative() {
    if (!blob) return;
    const file = new File([blob], `${filename}-${aspect.toLowerCase()}.png`, { type: 'image/png' });
    try {
      if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: 'FC ARENA',
          text: spec.shareUrl,
        });
        trackGrowthEvent('SHARE_CARD_SHARE');
        return;
      }
      // Never fall back to sharing a website URL when the user tapped Share Image.
      await download();
    } catch {
      // User dismissed native share sheet.
    }
  }

  async function copyLink() {
    const ok = await copyToClipboard(spec.shareUrl);
    if (ok) {
      trackGrowthEvent('PROMO_COPY');
      setStatusMessage('Share link copied.');
    } else {
      setStatusMessage('Could not copy automatically. Copy the link from your browser.');
    }
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Share card preview"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-auto max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#7dd3fc]/30 bg-[#081320] p-5 text-white shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#7dd3fc]">
              1-TAP SHARE CARD
            </p>
            <h2 className="mt-1 text-lg font-bold">Ready for Story, Status &amp; Feed</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-xl border border-white/15 px-3 text-sm font-semibold text-[#cbd5e1] hover:border-white/35"
          >
            Close
          </button>
        </div>

        <div className="mt-4 flex gap-2">
          {(['STORY', 'SQUARE'] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              onClick={() => setAspect(choice)}
              className={`min-h-10 flex-1 rounded-xl border text-xs font-bold uppercase tracking-[0.12em] transition ${
                aspect === choice
                  ? 'border-[#7dd3fc] bg-[#7dd3fc]/15 text-[#bae6fd]'
                  : 'border-white/12 text-[#9fb1c2] hover:border-white/30'
              }`}
            >
              {choice === 'STORY' ? 'Story (9:16)' : 'Square (1:1)'}
            </button>
          ))}
        </div>

        <div className="mt-4 flex max-h-[52vh] items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-[#040a12] p-3">
          {busy ? (
            <p className="py-12 text-sm text-[#9fb1c2]">Generating high-res card…</p>
          ) : previewUrl ? (
            <img
              src={previewUrl}
              alt="FC ARENA share card preview"
              className="max-h-[48vh] w-auto rounded-lg object-contain"
            />
          ) : (
            <p className="py-12 text-sm text-rose-300">Preview unavailable.</p>
          )}
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          <button
            type="button"
            disabled={!blob || busy || downloadBusy}
            onClick={() => void shareNative()}
            className="min-h-11 rounded-xl bg-[#7dd3fc] px-4 text-sm font-bold text-[#050c14] transition hover:bg-[#bae6fd] disabled:opacity-50"
          >
            Share Now
          </button>
          <button
            type="button"
            disabled={!previewUrl || !blob || busy || downloadBusy}
            onClick={() => void download()}
            className="min-h-11 rounded-xl border border-white/15 px-4 text-sm font-semibold text-white hover:border-[#7dd3fc]/50 disabled:opacity-50"
          >
            {downloadBusy ? 'Preparing…' : 'Download PNG'}
          </button>
          <button
            type="button"
            onClick={() => void copyLink()}
            className="min-h-11 rounded-xl border border-white/15 px-4 text-sm font-semibold text-[#cbd5e1] hover:border-white/35"
          >
            Copy Link
          </button>
        </div>

        {downloadTicket ? (
          <div className="mt-3">
            <CardDownloadReady card={downloadTicket} previewUrl={previewUrl} hidePreview />
          </div>
        ) : null}

        {statusMessage ? (
          <p className="mt-3 text-center text-xs font-medium text-[#7dd3fc]" role="status">
            {statusMessage}
          </p>
        ) : null}
      </div>
    </div>
  );
}
