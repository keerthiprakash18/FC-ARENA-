import { apiRequest } from '@/lib/api';

const ATTRIBUTION_STORE = 'fc_arena_growth_attribution_v1';

export interface GrowthAttribution {
  referralCode?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}

function cleanToken(value: string | null, pattern: RegExp, maxLen: number): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim().slice(0, maxLen);
  return pattern.test(trimmed) ? trimmed : undefined;
}

export function captureGrowthAttributionFromSearch(search: string): GrowthAttribution {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(search);
  const existing = readGrowthAttribution();

  const referralCode = cleanToken(params.get('ref'), /^[a-zA-Z0-9_-]+$/, 32)?.toUpperCase();
  const utmSource = cleanToken(params.get('utm_source'), /^[a-zA-Z0-9._-]+$/, 64);
  const utmMedium = cleanToken(params.get('utm_medium'), /^[a-zA-Z0-9._-]+$/, 64);
  const utmCampaign = cleanToken(params.get('utm_campaign'), /^[a-zA-Z0-9._-]+$/, 80);

  const merged: GrowthAttribution = {
    referralCode: referralCode ?? existing.referralCode,
    utmSource: utmSource ?? existing.utmSource,
    utmMedium: utmMedium ?? existing.utmMedium,
    utmCampaign: utmCampaign ?? existing.utmCampaign,
  };

  if (referralCode || utmSource || utmMedium || utmCampaign) {
    try {
      sessionStorage.setItem(ATTRIBUTION_STORE, JSON.stringify(merged));
    } catch {
      // Storage may be disabled in private browsing contexts.
    }
  }

  return merged;
}

export function readGrowthAttribution(): GrowthAttribution {
  if (typeof window === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(ATTRIBUTION_STORE);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as GrowthAttribution;
    return {
      referralCode: cleanToken(parsed.referralCode ?? null, /^[a-zA-Z0-9_-]+$/, 32)?.toUpperCase(),
      utmSource: cleanToken(parsed.utmSource ?? null, /^[a-zA-Z0-9._-]+$/, 64),
      utmMedium: cleanToken(parsed.utmMedium ?? null, /^[a-zA-Z0-9._-]+$/, 64),
      utmCampaign: cleanToken(parsed.utmCampaign ?? null, /^[a-zA-Z0-9._-]+$/, 80),
    };
  } catch {
    return {};
  }
}

export type GrowthEventName =
  | 'PLAY_STORE_CLICK'
  | 'SHARE_CARD_DOWNLOAD'
  | 'SHARE_CARD_SHARE'
  | 'PROMO_COPY'
  | 'PUBLIC_TOURNAMENT_VIEW'
  | 'PUBLIC_PLAYER_VIEW'
  | 'PUBLIC_H2H_VIEW'
  | 'REFERRAL_LINK_COPY';

export function trackGrowthEvent(event: GrowthEventName, extraPath?: string) {
  if (typeof window === 'undefined') return;
  const attribution = readGrowthAttribution();
  const path = (extraPath ?? window.location.pathname).slice(0, 160);
  void apiRequest('/public/growth-event', {
    method: 'POST',
    body: JSON.stringify({
      event,
      source: attribution.utmSource,
      medium: attribution.utmMedium,
      campaign: attribution.utmCampaign,
      refCode: attribution.referralCode,
      path: path.startsWith('/') ? path : `/${path}`,
    }),
  }).catch(() => {
    // Non-blocking best-effort analytics.
  });
}
