'use client';

import { safeWhatsappGroupUrl } from '@/lib/whatsapp-group-url';

interface WhatsappGroupCardProps {
  url: string | null | undefined;
  title?: string;
  subtitle?: string;
  adminPreview?: boolean;
  compact?: boolean;
}

export function WhatsappGroupCard({
  url,
  title = 'Official WhatsApp Group',
  subtitle = 'Confirmed players only — join for match alerts, opponent pings, and updates.',
  adminPreview = false,
  compact = false,
}: WhatsappGroupCardProps) {
  const safeUrl = safeWhatsappGroupUrl(url);
  if (!safeUrl) return null;
  const isChannel = safeUrl.includes('/channel/');

  return (
    <section
      aria-label={isChannel ? 'WhatsApp Channel' : 'WhatsApp Group'}
      className={`rounded-[20px] border border-emerald-400/45 shadow-lg ${compact ? 'p-3.5' : 'p-4'}`}
      style={{
        background:
          'linear-gradient(135deg, rgba(6,78,59,0.28) 0%, #0C1722 65%, #070C12 100%)',
        color: '#F3F6F5',
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="text-[10px] font-extrabold uppercase tracking-[0.14em]"
              style={{ color: '#6EE7B7' }}
            >
              {isChannel ? 'WhatsApp Channel' : 'Confirmed Players Only'}
            </span>
            {adminPreview ? (
              <span
                className="rounded-full border border-[#D9B977]/50 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider"
                style={{ color: '#F0D38F', backgroundColor: 'rgba(217,185,119,0.14)' }}
              >
                Admin preview
              </span>
            ) : null}
          </div>
          <h2
            className="mt-1 text-base font-black leading-snug [overflow-wrap:anywhere]"
            style={{ color: '#FFFFFF' }}
          >
            {title}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed" style={{ color: '#CBD5E1' }}>
            {subtitle}
          </p>
        </div>
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl px-5 text-sm font-extrabold shadow-md"
          style={{
            background: 'linear-gradient(135deg, #34D399 0%, #10B981 100%)',
            color: '#052E16',
          }}
        >
          {isChannel ? 'Open WhatsApp Channel ↗' : 'Join WhatsApp Group ↗'}
        </a>
      </div>
    </section>
  );
}
