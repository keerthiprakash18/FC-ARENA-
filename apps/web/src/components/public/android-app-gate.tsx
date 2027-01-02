'use client';

import Link from 'next/link';
import { Suspense, useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { FC_ARENA_LOGO_DATA_URI } from '@/lib/brand-assets';
import { trackGrowthEvent } from '@/lib/growth-attribution';
import {
  buildAndroidIntentUrl,
  buildPlayStoreInstallUrl,
  isAndroidBrowserVisitor,
  isGatedAppPath,
  isProductionGateHost,
} from '@/lib/android-app-gate';

type NativeWindow = Window & {
  FC_ARENA_ANDROID_AUTH?: unknown;
  FC_ARENA_ANDROID_UI?: unknown;
};

interface GateState {
  playStoreUrl: string;
  intentUrl: string;
  pathname: string;
}

function AndroidAppGateInner() {
  const pathname = usePathname() || '/';
  const searchParams = useSearchParams();
  const searchKey = searchParams?.toString() ?? '';
  const dialogRef = useRef<HTMLDivElement>(null);
  const [gate, setGate] = useState<GateState | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const win = window as NativeWindow;
    const search = searchKey ? `?${searchKey}` : (window.location.search || '');
    const shouldGate =
      isProductionGateHost(window.location.hostname || '') &&
      isGatedAppPath(pathname, search) &&
      isAndroidBrowserVisitor(window.navigator.userAgent || '', {
        hasNativeBridge: Boolean(win.FC_ARENA_ANDROID_AUTH || win.FC_ARENA_ANDROID_UI),
        maxTouchPoints: window.navigator.maxTouchPoints,
      });

    if (!shouldGate) {
      setGate(null);
      return;
    }

    const playStoreUrl = buildPlayStoreInstallUrl(pathname, search);
    const intentUrl = buildAndroidIntentUrl(pathname, search);
    setGate({ playStoreUrl, intentUrl, pathname });

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const sessionKey = `fc-arena-play-gate:${pathname}${search}`;
    let alreadyAttempted = false;
    try {
      alreadyAttempted = window.sessionStorage.getItem(sessionKey) === '1';
      if (!alreadyAttempted) window.sessionStorage.setItem(sessionKey, '1');
    } catch {
      alreadyAttempted = false;
    }

    let fallbackTimer: number | undefined;
    const clearFallback = () => {
      if (fallbackTimer !== undefined) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
      }
    };
    const handleVisibility = () => {
      if (document.hidden) clearFallback();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dialogRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    if (!alreadyAttempted) {
      document.addEventListener('visibilitychange', handleVisibility);
      window.addEventListener('pagehide', clearFallback);
      // Try launching the installed FC ARENA app first; if not installed, Android
      // follows browser_fallback_url straight to Google Play. A short timer covers
      // in-app browsers that silently block intent:// auto-launch without a tap.
      try {
        window.location.href = intentUrl;
      } catch {
        window.location.href = playStoreUrl;
      }
      fallbackTimer = window.setTimeout(() => {
        if (!document.hidden) {
          window.location.href = playStoreUrl;
        }
      }, 2200);
    }

    return () => {
      clearFallback();
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', clearFallback);
      document.body.style.overflow = prevOverflow;
    };
  }, [pathname, searchKey]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!gate || !dialog || !dialog.parentElement) return;
    const modified: Array<{ el: HTMLElement; prev: boolean }> = [];
    for (const child of Array.from(dialog.parentElement.children)) {
      if (child === dialog || !(child instanceof HTMLElement)) continue;
      modified.push({ el: child, prev: child.inert });
      child.inert = true;
    }
    dialog.focus();
    return () => {
      for (const entry of modified) {
        entry.el.inert = entry.prev;
      }
    };
  }, [gate]);

  if (!gate) return null;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="fc-android-gate-title"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 20px',
        background:
          'radial-gradient(circle at 50% 0%, rgba(217,185,119,0.16), transparent 52%), #0C1722',
        color: '#F5F6F4',
        textAlign: 'center',
        outline: 'none',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 380,
          borderRadius: 20,
          padding: '28px 22px',
          background: 'rgba(18, 30, 44, 0.96)',
          border: '1px solid rgba(217, 185, 119, 0.34)',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.45)',
        }}
      >
        <img
          src={FC_ARENA_LOGO_DATA_URI}
          alt="FC ARENA"
          width={68}
          height={68}
          style={{
            display: 'block',
            margin: '0 auto 14px',
            borderRadius: 16,
            border: '1px solid rgba(217, 185, 119, 0.45)',
          }}
        />
        <p
          style={{
            margin: '0 0 6px',
            fontSize: '0.72rem',
            fontWeight: 700,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
            color: '#D9B977',
          }}
        >
          Official Android App
        </p>
        <h1
          id="fc-android-gate-title"
          style={{
            margin: '0 0 10px',
            fontSize: '1.38rem',
            lineHeight: 1.25,
            fontWeight: 800,
            color: '#F5F6F4',
          }}
        >
          Install FC ARENA to Continue
        </h1>
        <p
          style={{
            margin: '0 0 22px',
            fontSize: '0.92rem',
            lineHeight: 1.5,
            color: '#CBD5E1',
          }}
        >
          Redirecting you to Google Play. Tournaments, Event Cups &amp; Fantasy open inside the
          FC ARENA Android app.
        </p>

        <a
          href={gate.playStoreUrl}
          onClick={() => trackGrowthEvent('PLAY_STORE_CLICK', gate.pathname)}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            minHeight: 48,
            padding: '12px 16px',
            borderRadius: 12,
            background: '#D9B977',
            color: '#0C1722',
            fontSize: '0.96rem',
            fontWeight: 800,
            textDecoration: 'none',
            marginBottom: 10,
          }}
        >
          Install on Google Play
        </a>

        <a
          href={gate.intentUrl}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            minHeight: 44,
            padding: '10px 16px',
            borderRadius: 12,
            background: 'transparent',
            border: '1px solid rgba(217, 185, 119, 0.42)',
            color: '#F5F6F4',
            fontSize: '0.88rem',
            fontWeight: 700,
            textDecoration: 'none',
            marginBottom: 12,
          }}
        >
          Already installed? Open in App
        </a>

        <Link
          href="/"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 36,
            padding: '4px 10px',
            color: '#94A3B8',
            fontSize: '0.8rem',
            fontWeight: 600,
            textDecoration: 'underline',
          }}
        >
          Back to Home
        </Link>
      </div>
    </div>
  );
}

export function AndroidAppGate() {
  return (
    <Suspense fallback={null}>
      <AndroidAppGateInner />
    </Suspense>
  );
}
