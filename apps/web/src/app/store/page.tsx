"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { AppShell } from "@/components/app/app-shell";
import { FcPageHeader } from "@/components/fc/fc-ui";
import { PlayerIdentityCard } from "@/components/experience/player-identity-card";
import {
  FlairTag,
  graphemeInitials,
  PrestigeCrestRow,
  PrestigeEmblem,
  StoreBadgeEmblem,
} from "@/components/experience/prestige-kit";
import {
  authenticatedRequest,
  getCurrentUser,
  invalidateSwrCachePrefix,
  type CurrentUser,
} from "@/lib/auth-client";
import {
  cosmeticAccent,
  cosmeticPalette,
  cosmeticRarityAccent,
  itemPlacementLabel,
  kindLabel,
  ledgerKindLabel,
  rarityLabel,
  type CosmeticKind,
  type CosmeticRarity,
  type DailyRewardsData,
  type StoreCatalogItem,
} from "@/lib/daily-rewards";
import {
  errorMessage,
  type ApiData,
  type PlayerExperience,
} from "@/lib/player-experience";
import { useFantasyAvailability } from "@/lib/use-fantasy-availability";
import styles from "./store.module.css";

interface CareerSnapshot {
  lifetimeStatistics: {
    matches: number;
    wins: number;
    goalsFor: number;
    winRate: number;
  };
}

type StoreFilter = "ALL" | CosmeticKind | "FREEZE" | "PRESTIGE";

interface HonourVaultEntry {
  id: string;
  name: string;
  kind: CosmeticKind;
  requirement: string;
  description: string;
  bonus?: string;
  earned: boolean;
  equipped: boolean;
  fromApi: boolean;
  equippable: boolean;
}

const HONOUR_VAULT_FALLBACK = [
  {
    id: "PRESTIGE_GOLD",
    matchKeys: ["prestige_gold", "ballon_winner", "24k", "arena gold"],
    title: "24K Arena Gold",
    kind: "BACKGROUND" as const,
    requirement: "Win a Ballon season (#1) or Best Player honour.",
    description: "Unbuyable winner-only gold collector card awarded purely on merit.",
    bonus: "+500 Arena Coins",
    equippable: true,
    check: (p?: PlayerExperience["prestige"]) =>
      (p?.ballonWins ?? 0) > 0 || Boolean(p?.canEquipLegendGold),
  },
  {
    id: "PRESTIGE_CHAMPION",
    matchKeys: ["tournament_champion", "prestige_champion", "champion", "crown"],
    title: "Champion's Crown",
    kind: "BADGE" as const,
    requirement: "Win an official FC ARENA tournament title.",
    description: "Imperial sovereign crest unlocked strictly by lifting a trophy.",
    bonus: "+200 Arena Coins",
    equippable: false,
    check: (p?: PlayerExperience["prestige"]) => (p?.championships ?? 0) > 0,
  },
  {
    id: "PRESTIGE_BOOT",
    matchKeys: ["golden_boot", "prestige_boot", "boot", "striker"],
    title: "Molten Striker Boot",
    kind: "BADGE" as const,
    requirement: "Finish a tournament as Golden Boot winner.",
    description: "Forged amber-crimson finisher mark earned by top scorers.",
    bonus: "+150 Arena Coins",
    equippable: false,
    check: (p?: PlayerExperience["prestige"]) => (p?.goldenBoots ?? 0) > 0,
  },
  {
    id: "PRESTIGE_GLOVE",
    matchKeys: ["golden_glove", "prestige_glove", "glove", "wall"],
    title: "Glacier Wall Glove",
    kind: "BADGE" as const,
    requirement: "Finish a tournament as Golden Glove winner.",
    description: "Crystalline cyan goalkeeper crest reserved for elite defenses.",
    bonus: "+150 Arena Coins",
    equippable: false,
    check: (p?: PlayerExperience["prestige"]) => (p?.goldenGloves ?? 0) > 0,
  },
  {
    id: "PRESTIGE_PODIUM",
    matchKeys: ["ballon_podium", "prestige_podium", "podium", "silver aura"],
    title: "Podium Silver Aura",
    kind: "BACKGROUND" as const,
    requirement: "Finish top 3 in a locked Ballon season.",
    description: "Brushed platinum halo celebrating verified season podium finishers.",
    bonus: "+250 / +150 Arena Coins",
    equippable: false,
    check: (p?: PlayerExperience["prestige"]) => (p?.ballonPodiums ?? 0) > 0,
  },
] as const;

function ArenaCoinIcon({ size = 18 }: { size?: number }) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <defs>
        <linearGradient id={gradId} x1="3" y1="2" x2="21" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f5e1ad" />
          <stop offset="52%" stopColor="#d9b977" />
          <stop offset="100%" stopColor="#9c7328" />
        </linearGradient>
      </defs>
      <circle cx="12" cy="12" r="10.25" fill={`url(#${gradId})`} stroke="#7a571c" strokeWidth="1" />
      <circle cx="12" cy="12" r="7.5" fill="none" stroke="#fff3cf" strokeOpacity="0.58" strokeWidth="0.9" />
      <path d="M12 6.8L16.3 12L12 17.2L7.7 12L12 6.8Z" fill="#0c1722" fillOpacity="0.72" />
      <path d="M12 9.1L14.3 12L12 14.9L9.7 12L12 9.1Z" fill="#f3dca0" />
    </svg>
  );
}

function StreakIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8.6 1.6L3.4 9.1h4.1l-.5 5.3 5.6-7.6H8.4l.2-5.2Z"
        fill="currentColor"
      />
    </svg>
  );
}

function FreezeShieldIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.5L4.5 5.8v5.8c0 5 3.3 9.2 7.5 10.4 4.2-1.2 7.5-5.4 7.5-10.4V5.8L12 2.5Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M12 7v10M7.8 9.5l8.4 5M16.2 9.5l-8.4 5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function LockIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.8" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.2 7V5.1a2.8 2.8 0 015.6 0V7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function perkDestination(
  kind: CosmeticKind | "FREEZE",
  fantasyEnabled = false,
): { label: string; short: string; href?: string; cta?: string } {
  if (kind === "FREEZE") {
    return {
      label: "Daily Check-in Streak Shield",
      short: "Check-in Streak",
      href: "/experience#daily-check-in",
      cta: "View Streak →",
    };
  }
  const short = itemPlacementLabel(kind);
  switch (kind) {
    case "BACKGROUND":
    case "BADGE":
    case "TITLE":
      return {
        label: "Profile & Public Player Card",
        short,
        href: "/experience",
        cta: "View on Card →",
      };
    case "SHARE_THEME":
      return {
        label: "Player & Match Share Cards",
        short,
        href: "/experience",
        cta: "Open Share →",
      };
    case "CHAT_FLAIR":
      return {
        label: "Arena Talk Posts & Replies",
        short,
        href: "/arena-talk",
        cta: "See in Talk →",
      };
    case "PITCH_THEME":
      return fantasyEnabled
        ? {
            label: "Fantasy Squad Pitch",
            short,
            href: "/fantasy",
            cta: "Open Pitch →",
          }
        : {
            label: "Fantasy Squad Pitch (when available)",
            short,
          };
  }
}

function rarityClassName(rarity?: CosmeticRarity) {
  if (rarity === "LEGENDARY") return styles.rarityLEGENDARY;
  if (rarity === "EPIC") return styles.rarityEPIC;
  if (rarity === "RARE") return styles.rarityRARE;
  return styles.rarityCOMMON;
}

function pitchSurfacePalette(id: string): { bg: string; line: string } {
  if (id === "PITCH_GOLD_ARENA") {
    return {
      bg: "linear-gradient(180deg, #32270f 0%, #191408 100%)",
      line: "#e8ca80",
    };
  }
  if (id === "PITCH_NIGHT_VELVET") {
    return {
      bg: "linear-gradient(180deg, #0d2b22 0%, #071712 100%)",
      line: "#9de2c4",
    };
  }
  return {
    bg: "repeating-linear-gradient(90deg, #13462c 0 18px, #0f3a24 18px 36px)",
    line: "#c7f2d6",
  };
}

function formatDropEndIst(iso?: string): string {
  if (!iso) return "Ends Sunday 11:59 PM IST";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Ends Sunday 11:59 PM IST";
  const formatted = date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Ends ${formatted} IST`;
}

const ItemVisualStage = memo(function ItemVisualStage({
  id,
  name,
  kind,
  palette,
  accent,
  playerName,
  size = "card",
}: {
  id: string;
  name: string;
  kind: CosmeticKind;
  palette?: readonly [string, string];
  accent?: string | null;
  playerName: string;
  size?: "card" | "hero";
}) {
  const [c1, c2] = palette ?? cosmeticPalette(id);
  const edge = accent ?? cosmeticAccent(id) ?? "#d9b977";
  const shortName = playerName.slice(0, 14);
  const initials = graphemeInitials(playerName, 2);

  if (kind === "BACKGROUND") {
    return (
      <div
        className={styles.stage}
        style={{
          background: `radial-gradient(circle at 72% 20%, ${edge}40, transparent 56%), linear-gradient(145deg, ${c1}, ${c2})`,
        }}
        aria-hidden="true"
      >
        <div
          className={`${styles.miniCard} ${size === "hero" ? styles.heroStageTilt : ""}`}
          style={{
            borderColor: `${edge}bb`,
            background: `linear-gradient(155deg, ${c1}, #091018)`,
          }}
        >
          <div className={styles.miniCardTop}>
            <span className={styles.miniCardOvr} style={{ color: edge }}>
              99
            </span>
            <span className={styles.miniCardOvr} style={{ color: edge, opacity: 0.78, fontSize: 8.5 }}>
              {initials}
            </span>
          </div>
          <span className={styles.miniCardCenter}>
            <StoreBadgeEmblem id={id} size={size === "hero" ? 34 : 28} />
          </span>
          <span className={styles.miniCardName}>{shortName}</span>
        </div>
      </div>
    );
  }

  if (kind === "SHARE_THEME") {
    return (
      <div
        className={styles.stage}
        style={{
          background: `radial-gradient(circle at 30% 20%, ${edge}30, transparent 55%), linear-gradient(155deg, ${c1}, ${c2})`,
        }}
        aria-hidden="true"
      >
        <div
          className={`${styles.miniStory} ${size === "hero" ? styles.heroStageTilt : ""}`}
          style={{
            borderColor: `${edge}bb`,
            background: `linear-gradient(180deg, ${c1}, #080e16)`,
          }}
        >
          <span className={styles.miniStoryBrand} style={{ color: edge }}>
            FC ARENA
          </span>
          <StoreBadgeEmblem id={id} size={22} />
          <span className={styles.miniStoryScore}>3 — 1</span>
          <span className={styles.miniStoryBar} style={{ background: edge }} />
        </div>
      </div>
    );
  }

  if (kind === "CHAT_FLAIR") {
    return (
      <div
        className={styles.stage}
        style={{
          background: `radial-gradient(circle at 50% 48%, ${edge}28, transparent 62%), linear-gradient(145deg, ${c1}, #080f18)`,
        }}
        aria-hidden="true"
      >
        <div className={`${styles.miniFlairCard} ${size === "hero" ? styles.heroStageTilt : ""}`}>
          <div className={styles.miniFlairRow} style={{ borderColor: `${edge}88` }}>
            <span className={styles.miniFlairInitials} style={{ borderColor: edge }}>
              {initials}
            </span>
            <span className={styles.miniFlairName}>{shortName}</span>
          </div>
          <FlairTag chatFlair={id} compact />
        </div>
      </div>
    );
  }

  if (kind === "PITCH_THEME") {
    const pitch = pitchSurfacePalette(id);
    return (
      <div
        className={styles.stage}
        style={{
          background: `radial-gradient(circle at 50% 45%, ${pitch.line}22, transparent 62%), linear-gradient(155deg, ${c1}, ${c2})`,
        }}
        aria-hidden="true"
      >
        <div
          className={`${styles.miniPitch} ${size === "hero" ? styles.heroStageTilt : ""}`}
          style={{ background: pitch.bg, borderColor: `${pitch.line}bb`, color: pitch.line }}
        >
          <span className={styles.miniPitchMid} style={{ background: `${pitch.line}88` }} />
          <span className={styles.miniPitchBoxLeft} />
          <span className={styles.miniPitchBoxRight} />
          <span className={styles.miniPitchCircle} />
          <span className={styles.miniPitchPip} style={{ left: "24%", top: "28%", background: pitch.line }} />
          <span className={styles.miniPitchPip} style={{ left: "24%", bottom: "28%", background: pitch.line }} />
          <span className={styles.miniPitchPip} style={{ left: "50%", top: "50%", transform: "translate(-50%,-50%)", background: pitch.line }} />
          <span className={styles.miniPitchPip} style={{ right: "24%", top: "30%", background: pitch.line }} />
          <span className={styles.miniPitchPip} style={{ right: "24%", bottom: "30%", background: pitch.line }} />
        </div>
      </div>
    );
  }

  if (kind === "TITLE") {
    return (
      <div
        className={styles.stage}
        style={{
          background: `radial-gradient(circle at 50% 42%, ${edge}2c, transparent 60%), linear-gradient(145deg, ${c1}, #080f18)`,
        }}
        aria-hidden="true"
      >
        <div
          className={`${styles.miniTitleRibbon} ${size === "hero" ? styles.heroStageTilt : ""}`}
          style={{ borderColor: `${edge}cc`, color: edge }}
        >
          <StoreBadgeEmblem id={id} size={20} />
          <strong>{name}</strong>
        </div>
      </div>
    );
  }

  return (
    <div
      className={styles.stage}
      style={{
        background: `radial-gradient(circle at 50% 46%, ${edge}36, transparent 60%), linear-gradient(145deg, ${c1}, #080f18)`,
      }}
      aria-hidden="true"
    >
      <div
        className={`${styles.miniBadgePedestal} ${size === "hero" ? styles.heroStageTilt : ""}`}
        style={{ borderColor: `${edge}cc` }}
      >
        <StoreBadgeEmblem id={id} size={size === "hero" ? 48 : 44} />
      </div>
    </div>
  );
});

type PendingPurchase =
  | {
      kind: "cosmetic";
      item: StoreCatalogItem;
      price: number;
    }
  | {
      kind: "streak-freeze";
      price: number;
    };

export default function ArenaStorePage() {
  const router = useRouter();
  const fantasyEnabled = useFantasyAvailability();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [career, setCareer] = useState<CareerSnapshot | null>(null);
  const [experience, setExperience] = useState<PlayerExperience | null>(null);
  const [rewards, setRewards] = useState<DailyRewardsData | null>(null);
  const [filter, setFilter] = useState<StoreFilter>("ALL");
  const [previewBackground, setPreviewBackground] = useState<string | null>(null);
  const [previewBadge, setPreviewBadge] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState<string | null>(null);
  const [previewExtra, setPreviewExtra] = useState<StoreCatalogItem | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ text: string; href?: string; cta?: string } | null>(null);
  const [pendingPurchase, setPendingPurchase] = useState<PendingPurchase | null>(null);
  const pendingRef = useRef(false);
  const confirmDialogRef = useRef<HTMLDivElement | null>(null);
  const confirmCancelRef = useRef<HTMLButtonElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!pendingPurchase) return;
    lastFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      confirmCancelRef.current?.focus();
    }, 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pendingRef.current) {
        event.preventDefault();
        setPendingPurchase(null);
        return;
      }
      if (event.key === "Tab" && confirmDialogRef.current) {
        const focusables = Array.from(
          confirmDialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
      lastFocusedRef.current?.focus?.();
    };
  }, [pendingPurchase]);

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      setError("");
      try {
        const [u, c, exp, rw] = await Promise.all([
          getCurrentUser(),
          authenticatedRequest<ApiData<CareerSnapshot>>("/players/me/career", { signal }),
          authenticatedRequest<ApiData<PlayerExperience>>("/experience/me", { signal }),
          authenticatedRequest<ApiData<DailyRewardsData>>("/experience/me/check-in", { signal }),
        ]);
        if (signal?.aborted) return;
        setUser(u);
        setCareer(c.data);
        setExperience(exp.data);
        setRewards(rw.data);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof ApiError && err.status === 401) {
          router.replace("/login");
          return;
        }
        setError(errorMessage(err));
      }
    },
    [router],
  );

  const refreshRewardsOnly = useCallback(async () => {
    try {
      const [exp, rw] = await Promise.all([
        authenticatedRequest<ApiData<PlayerExperience>>("/experience/me"),
        authenticatedRequest<ApiData<DailyRewardsData>>("/experience/me/check-in"),
      ]);
      setExperience(exp.data);
      setRewards(rw.data);
    } catch {
      // Keep current store view intact on transient refresh failure.
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadAll(controller.signal);
    const refresh = () => {
      void refreshRewardsOnly();
    };
    window.addEventListener("fc-arena:rewards-changed", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("fc-arena:rewards-changed", refresh);
    };
  }, [loadAll, refreshRewardsOnly]);

  async function act(kind: "purchase" | "equip" | "streak-freeze", itemId?: string) {
    if (pendingRef.current || !rewards) return;
    pendingRef.current = true;
    setBusy(true);
    setError("");
    setNotice(null);
    try {
      const targetItem =
        kind === "streak-freeze"
          ? null
          : rewards.catalog.find((i) => i.id === itemId) ??
            rewards.prestigeCatalog?.find((i) => i.id === itemId) ??
            null;
      const dest =
        kind === "streak-freeze"
          ? perkDestination("FREEZE", fantasyEnabled)
          : targetItem
            ? perkDestination(targetItem.kind, fantasyEnabled)
            : { label: "Profile Card", short: "Profile", href: "/experience", cta: "View Card →" };

      const url =
        kind === "streak-freeze"
          ? "/experience/me/perks/streak-freeze"
          : `/experience/me/cosmetics/${kind}`;
      const body = kind === "streak-freeze" ? { intent: "STREAK_FREEZE" } : { itemId };
      const response = await authenticatedRequest<ApiData<DailyRewardsData>>(url, {
        method: kind === "equip" ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
      invalidateSwrCachePrefix("/experience/me");
      setRewards(response.data);
      setExperience((prev) =>
        prev
          ? {
              ...prev,
              cosmetics: response.data.cosmetics,
              prestige: response.data.prestige ?? prev.prestige,
            }
          : prev,
      );
      if (kind === "equip") {
        setPreviewBackground(null);
        setPreviewBadge(null);
        setPreviewTitle(null);
        setPreviewExtra(null);
        if (targetItem) setPreviewOpen(true);
        window.dispatchEvent(new Event("fc-arena:cosmetics-changed"));
      }
      const receipt = response.data.receipt;
      setNotice(
        kind === "streak-freeze"
          ? {
              text: `Streak Freeze added! Auto-protects your Daily Check-in streak (${dest.label}).`,
              href: dest.href,
              cta: dest.cta,
            }
          : kind === "purchase"
            ? receipt?.alreadyApplied
              ? { text: `You already own this item — shown on ${dest.label}.`, href: dest.href, cta: dest.cta }
              : {
                  text: `Unlocked${targetItem ? ` ${targetItem.name}` : ""}! Tap Equip to show it on ${dest.label}.`,
                }
            : {
                text: `Equipped${targetItem ? ` ${targetItem.name}` : ""}! Live on your ${dest.label}.`,
                href: dest.href,
                cta: dest.cta,
              },
      );
      setPendingPurchase(null);
      window.dispatchEvent(new Event("fc-arena:rewards-changed"));
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("fc-arena-rewards");
        channel.postMessage("changed");
        channel.close();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      pendingRef.current = false;
      setBusy(false);
    }
  }

  function requestCosmeticPurchase(item: StoreCatalogItem) {
    if (busy || item.owned) return;
    const price = item.effectivePrice ?? item.price;
    if (!rewards || rewards.balance < price) return;
    setError("");
    setPendingPurchase({ kind: "cosmetic", item, price });
  }

  function requestFreezePurchase() {
    if (busy || !rewards || freezes >= maxFreezes || rewards.balance < freezePrice) return;
    setError("");
    setPendingPurchase({ kind: "streak-freeze", price: freezePrice });
  }

  function confirmPendingPurchase() {
    if (!pendingPurchase || busy) return;
    if (pendingPurchase.kind === "streak-freeze") {
      void act("streak-freeze");
    } else {
      void act("purchase", pendingPurchase.item.id);
    }
  }

  const prestige = rewards?.prestige ?? experience?.prestige;
  const activeBackground =
    previewBackground ?? rewards?.cosmetics.background ?? experience?.cosmetics?.background ?? "CLASSIC";
  const activeBadge =
    previewBadge ?? rewards?.cosmetics.badge ?? experience?.cosmetics?.badge ?? null;
  const activeTitle =
    previewTitle ?? rewards?.cosmetics.title ?? experience?.cosmetics?.title ?? null;
  const isPreviewing =
    previewBackground !== null ||
    previewBadge !== null ||
    previewTitle !== null ||
    previewExtra !== null;
  const playerName = user?.player?.identity?.inGameName || user?.fullName || "Player";
  const playerInitials = graphemeInitials(playerName, 2);

  const spotlightItem = useMemo(() => {
    if (!rewards?.catalog.length) return null;
    if (rewards.weeklyDrop) {
      const found = rewards.catalog.find((item) => item.id === rewards.weeklyDrop?.itemId);
      if (found) return found;
    }
    return rewards.catalog.find((item) => item.rarity === "LEGENDARY") ?? rewards.catalog[0];
  }, [rewards]);

  const previewLabel = useMemo(() => {
    const prestigeBg = previewBackground
      ? rewards?.prestigeCatalog?.find((i) => i.id === previewBackground)
      : null;
    const prestigeBadge = previewBadge
      ? rewards?.prestigeCatalog?.find((i) => i.id === previewBadge)
      : null;
    if (previewExtra) return `${previewExtra.name} · ${rarityLabel(previewExtra.rarity)}`;
    if (prestigeBg) return `${prestigeBg.name} · Earned Only`;
    if (prestigeBadge) return `${prestigeBadge.name} · Earned Only`;
    if (previewBackground === "PRESTIGE_GOLD") return "24K Arena Gold · Earned Only";
    const bgItem = previewBackground ? rewards?.catalog.find((i) => i.id === previewBackground) : null;
    const badgeItem = previewBadge ? rewards?.catalog.find((i) => i.id === previewBadge) : null;
    const titleItem = previewTitle ? rewards?.catalog.find((i) => i.id === previewTitle) : null;
    if (bgItem) return `${bgItem.name} · ${rarityLabel(bgItem.rarity)}`;
    if (badgeItem) return `${badgeItem.name} · ${rarityLabel(badgeItem.rarity)}`;
    if (titleItem) return `${titleItem.name} · ${rarityLabel(titleItem.rarity)}`;
    return "Your equipped collector look";
  }, [previewBackground, previewBadge, previewTitle, previewExtra, rewards]);

  const filteredCatalog = useMemo(() => {
    const items = rewards?.catalog ?? [];
    if (filter === "PRESTIGE" || filter === "FREEZE") return [];
    if (filter === "ALL") return items;
    return items.filter((item) => item.kind === filter);
  }, [filter, rewards]);

  const vaultItems = useMemo<HonourVaultEntry[]>(() => {
    const apiItems = rewards?.prestigeCatalog ?? [];
    const entries: HonourVaultEntry[] = apiItems.map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
      requirement: item.requirement,
      description: item.description,
      earned: item.earned,
      equipped: item.equipped,
      fromApi: true,
      equippable: item.id === "PRESTIGE_GOLD",
    }));

    const matchedText = apiItems
      .map((item) => `${item.id} ${item.name}`.toLowerCase())
      .join(" | ");

    for (const fallback of HONOUR_VAULT_FALLBACK) {
      const alreadyPresent = fallback.matchKeys.some((key) => matchedText.includes(key));
      if (!alreadyPresent) {
        entries.push({
          id: fallback.id,
          name: fallback.title,
          kind: fallback.kind,
          requirement: fallback.requirement,
          description: fallback.description,
          bonus: fallback.bonus,
          earned: fallback.check(prestige),
          equipped:
            (fallback.kind === "BACKGROUND" && rewards?.cosmetics.background === fallback.id) ||
            (fallback.kind === "BADGE" && rewards?.cosmetics.badge === fallback.id),
          fromApi: false,
          equippable: fallback.equippable,
        });
      }
    }
    return entries;
  }, [prestige, rewards]);

  const freezes = rewards?.streakFreezes ?? 0;
  const maxFreezes = rewards?.maxStreakFreezes ?? 3;
  const freezePrice = rewards?.streakFreezePrice ?? 100;
  const dropDiscount = rewards?.weeklyDrop?.discountPercent ?? 20;

  function previewItem(item: StoreCatalogItem) {
    if (item.kind === "BACKGROUND") {
      setPreviewBackground(item.id);
      setPreviewExtra(null);
    } else if (item.kind === "BADGE") {
      setPreviewBadge(item.id);
      setPreviewExtra(null);
    } else if (item.kind === "TITLE") {
      setPreviewTitle(item.id);
      setPreviewExtra(null);
    } else {
      setPreviewExtra(item);
    }
    setPreviewOpen(true);
  }

  function clearPreview() {
    setPreviewBackground(null);
    setPreviewBadge(null);
    setPreviewTitle(null);
    setPreviewExtra(null);
  }

  const hasEquippedResets =
    rewards &&
    (rewards.cosmetics.background !== "CLASSIC" ||
      Boolean(rewards.cosmetics.badge) ||
      Boolean(rewards.cosmetics.title) ||
      Boolean(rewards.cosmetics.shareTheme && rewards.cosmetics.shareTheme !== "CLASSIC") ||
      Boolean(rewards.cosmetics.chatFlair) ||
      Boolean(rewards.cosmetics.pitchTheme && rewards.cosmetics.pitchTheme !== "CLASSIC"));

  return (
    <AppShell currentUser={user || undefined}>
      <div className={styles.page}>
        <FcPageHeader
          title="Arena Store"
          icon="sparkle"
          subtitle="Collector card foils, story posters, badges, titles, chat flair, pitch themes & Streak Freeze."
          action={
            <div className={styles.headerBtns}>
              <button
                type="button"
                className={`${styles.headerBtn} ${previewOpen ? styles.headerBtnActive : ""}`}
                onClick={() => setPreviewOpen((v) => !v)}
              >
                {previewOpen ? "Hide Card" : "My Card"}
              </button>
              <Link href="/experience#daily-check-in" className={styles.headerBtn}>
                Check-in
              </Link>
            </div>
          }
        />

        {/* Brushed Obsidian Collector HUD */}
        <section className={styles.hudBar} aria-label="Arena Coins wallet">
          <div className={styles.hudStats}>
            <div className={styles.hudCoinChip}>
              <ArenaCoinIcon size={22} />
              <div className={styles.hudCoinMeta}>
                <strong>{rewards ? rewards.balance.toLocaleString() : "—"}</strong>
                <small>Coins</small>
              </div>
            </div>
            <div className={styles.hudPill}>
              <span className={styles.hudPillIcon}>
                <StreakIcon size={14} />
              </span>
              <strong>{rewards ? `${rewards.streak}d` : "—"}</strong>
              <small>Streak</small>
            </div>
            <div className={styles.hudPill}>
              <span className={`${styles.hudPillIcon} ${styles.hudShieldIcon}`}>
                <FreezeShieldIcon size={15} />
              </span>
              <strong>
                {freezes}/{maxFreezes}
              </strong>
              <small>Freeze</small>
            </div>
          </div>
          <Link href="/experience#daily-check-in" className={styles.earnBtn}>
            {rewards?.claimedToday ? "Earn Coins" : "Claim Daily +"}
          </Link>
        </section>

        {error && (
          <div role="alert" className={`${styles.notice} ${styles.noticeError} ${styles.noticeRow}`}>
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadAll()}
              className={styles.miniGhostBtn}
            >
              Retry
            </button>
          </div>
        )}
        {notice && (
          <div role="status" className={`${styles.notice} ${styles.noticeSuccess} ${styles.noticeRow}`}>
            <span>{notice.text}</span>
            {notice.href && notice.cta && (
              <Link href={notice.href} className={styles.noticeCta}>
                {notice.cta}
              </Link>
            )}
          </div>
        )}

        {/* Where your equipped items appear */}
        <div className={styles.perkMap} aria-label="Where equipped Store items appear">
          <span className={styles.perkMapLabel}>Shows on</span>
          <Link href="/experience" className={styles.perkMapLink}>
            Profile Card ↗
          </Link>
          <Link href="/arena-talk" className={styles.perkMapLink}>
            Arena Talk Flair ↗
          </Link>
          {fantasyEnabled ? (
            <Link href="/fantasy" className={styles.perkMapLink}>
              Fantasy Pitch ↗
            </Link>
          ) : null}
          <Link href="/experience#daily-check-in" className={styles.perkMapLink}>
            Check-in Streak ↗
          </Link>
        </div>

        {!error && (!user || !career || !rewards) ? (
          <div className={styles.packGrid} role="status" aria-label="Loading Arena Store">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <div key={idx} className={styles.skeletonCard} />
            ))}
          </div>
        ) : !user || !career || !rewards ? null : (
          <>
            {/* Live Interactive Preview Studio */}
            {previewOpen && (
              <section className={styles.previewDrawer} aria-label="Live player card preview">
                <div className={styles.previewDrawerHead}>
                  <div>
                    <span className={styles.eyebrowGold}>Live Preview Studio</span>
                    <p className={styles.previewTitle}>{previewLabel}</p>
                    <p className={styles.previewSubMeta}>
                      Rendered live with your real career stats and earned honours.
                    </p>
                  </div>
                  <div className={styles.previewDrawerActions}>
                    {isPreviewing && (
                      <button type="button" className={styles.miniGhostBtn} onClick={clearPreview}>
                        Reset
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.miniGhostBtn}
                      onClick={() => setPreviewOpen(false)}
                    >
                      Close
                    </button>
                  </div>
                </div>

                <div
                  className={`${styles.previewBodyGrid} ${previewExtra ? styles.previewBodyGridSplit : ""}`}
                >
                  <div>
                    <div className={styles.previewCardWrap}>
                      <PlayerIdentityCard
                        player={{
                          name: playerName,
                          code: user.player?.playerCode || null,
                          avatar: user.player?.profileImageUrl || null,
                          verified: user.player?.identity?.isVerified || false,
                          matches: career.lifetimeStatistics.matches,
                          wins: career.lifetimeStatistics.wins,
                          goals: career.lifetimeStatistics.goalsFor,
                          winRate: career.lifetimeStatistics.winRate,
                        }}
                        progress={
                          experience
                            ? {
                                ...experience,
                                cosmetics: {
                                  ...experience.cosmetics,
                                  background: activeBackground,
                                  badge: activeBadge,
                                  title: activeTitle,
                                },
                                prestige,
                              }
                            : null
                        }
                      />
                    </div>
                    {prestige && prestige.badges.length > 0 && (
                      <div className={styles.previewCrestWrap}>
                        <span className={styles.previewCrestLabel}>Earned Honours</span>
                        <PrestigeCrestRow
                          prestige={prestige}
                          max={5}
                          compact
                          className={styles.vaultCrestRow}
                        />
                      </div>
                    )}
                  </div>

                  {previewExtra && (
                    <div className={styles.previewExtraStage}>
                      <div className={styles.previewExtraHead}>
                        <span className={styles.previewExtraLabel}>{previewExtra.name}</span>
                        <span className={styles.previewExtraPlacement}>
                          Shows on: {itemPlacementLabel(previewExtra.kind)}
                        </span>
                      </div>

                      {previewExtra.kind === "CHAT_FLAIR" && (
                        <div className={styles.previewTalkMock}>
                          <span className={styles.previewTalkAvatar}>{playerInitials}</span>
                          <div className={styles.previewTalkContent}>
                            <div className={styles.previewTalkTop}>
                              <span className={styles.previewTalkName}>{playerName}</span>
                              <FlairTag chatFlair={previewExtra.id} />
                            </div>
                            <p className={styles.previewTalkLine}>
                              Ready for tonight&apos;s knockout fixture — let&apos;s keep the streak alive.
                            </p>
                          </div>
                        </div>
                      )}

                      {previewExtra.kind === "SHARE_THEME" && (
                        <div
                          className={styles.previewStoryPoster}
                          style={{
                            borderColor: `${previewExtra.accent ?? cosmeticAccent(previewExtra.id) ?? "#d9b977"}99`,
                            background: `linear-gradient(165deg, ${(previewExtra.palette ?? cosmeticPalette(previewExtra.id))[0]}, ${(previewExtra.palette ?? cosmeticPalette(previewExtra.id))[1]})`,
                          }}
                        >
                          <div
                            className={styles.previewStoryTop}
                            style={{ color: previewExtra.accent ?? cosmeticAccent(previewExtra.id) ?? "#d9b977" }}
                          >
                            <span>FC ARENA</span>
                            <span>Story Poster</span>
                          </div>
                          <p className={styles.previewStoryName}>{playerName}</p>
                          <div className={styles.previewStoryStats}>
                            <div>
                              <strong>{career.lifetimeStatistics.matches}</strong>
                              <span>Matches</span>
                            </div>
                            <div>
                              <strong>{career.lifetimeStatistics.wins}</strong>
                              <span>Wins</span>
                            </div>
                            <div>
                              <strong>{career.lifetimeStatistics.goalsFor}</strong>
                              <span>Goals</span>
                            </div>
                          </div>
                        </div>
                      )}

                      {previewExtra.kind === "PITCH_THEME" && (() => {
                        const pitch = pitchSurfacePalette(previewExtra.id);
                        return (
                          <div
                            className={styles.previewPitchBoard}
                            style={{ background: pitch.bg, borderColor: `${pitch.line}aa`, color: pitch.line }}
                          >
                            <span className={styles.previewPitchLine} style={{ background: `${pitch.line}88` }} />
                            <span className={styles.previewPitchCircle} />
                            <div className={styles.previewPitchCaptain}>
                              <span className={styles.previewPitchShirt} style={{ borderColor: pitch.line }}>
                                {playerInitials}
                              </span>
                              <span className={styles.previewPitchTag}>{playerName}</span>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {hasEquippedResets && (
                  <div className={styles.resetRow}>
                    {rewards.cosmetics.background !== "CLASSIC" && (
                      <button type="button" disabled={busy} onClick={() => void act("equip", "CLASSIC")}>
                        Classic theme
                      </button>
                    )}
                    {rewards.cosmetics.badge && (
                      <button type="button" disabled={busy} onClick={() => void act("equip", "NONE_BADGE")}>
                        Clear badge
                      </button>
                    )}
                    {rewards.cosmetics.title && (
                      <button type="button" disabled={busy} onClick={() => void act("equip", "NONE_TITLE")}>
                        Clear title
                      </button>
                    )}
                    {rewards.cosmetics.shareTheme && rewards.cosmetics.shareTheme !== "CLASSIC" && (
                      <button type="button" disabled={busy} onClick={() => void act("equip", "CLASSIC_SHARE")}>
                        Classic story
                      </button>
                    )}
                    {rewards.cosmetics.chatFlair && (
                      <button type="button" disabled={busy} onClick={() => void act("equip", "NONE_FLAIR")}>
                        Clear flair
                      </button>
                    )}
                    {rewards.cosmetics.pitchTheme && rewards.cosmetics.pitchTheme !== "CLASSIC" && (
                      <button type="button" disabled={busy} onClick={() => void act("equip", "CLASSIC_PITCH")}>
                        Classic pitch
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Flagship Hero Offer Vault */}
            {spotlightItem && (
              <section className={styles.heroOffer} aria-label="Featured Store Offer">
                <span className={styles.heroSheen} aria-hidden="true" />
                <div className={styles.heroOfferCopy}>
                  <div className={styles.heroBadges}>
                    <span className={styles.dropTag}>
                      {rewards.weeklyDrop?.active
                        ? `-${dropDiscount}% DROP`
                        : "FLAGSHIP EDITION"}
                    </span>
                    <span className={`${styles.rarityChip} ${rarityClassName(spotlightItem.rarity)}`}>
                      {rarityLabel(spotlightItem.rarity)}
                    </span>
                  </div>
                  <h2 className={styles.heroOfferTitle}>{spotlightItem.name}</h2>
                  <p className={styles.heroOfferSub}>{spotlightItem.description}</p>
                  <span className={styles.heroPlacementMeta}>
                    Shows on: {itemPlacementLabel(spotlightItem.kind)}
                  </span>
                  <div className={styles.heroOfferActions}>
                    <button
                      type="button"
                      className={styles.goldCta}
                      disabled={
                        busy ||
                        spotlightItem.equipped ||
                        (!spotlightItem.owned &&
                          rewards.balance < (spotlightItem.effectivePrice ?? spotlightItem.price))
                      }
                      onClick={() =>
                        spotlightItem.owned
                          ? void act("equip", spotlightItem.id)
                          : requestCosmeticPurchase(spotlightItem)
                      }
                    >
                      {spotlightItem.equipped ? (
                        "Equipped ✓"
                      ) : spotlightItem.owned ? (
                        "Equip Now"
                      ) : (
                        <>
                          <span>Buy ·</span>
                          <ArenaCoinIcon size={16} />
                          <span>{spotlightItem.effectivePrice ?? spotlightItem.price}</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className={styles.ghostDarkBtn}
                      onClick={() => previewItem(spotlightItem)}
                    >
                      Preview
                    </button>
                  </div>
                  {rewards.weeklyDrop?.active &&
                    spotlightItem.effectivePrice !== undefined &&
                    spotlightItem.effectivePrice < spotlightItem.price && (
                      <span className={styles.strikeMeta}>
                        Was <s>{spotlightItem.price}</s> · {formatDropEndIst(rewards.weeklyDrop.endsAt)}
                      </span>
                    )}
                </div>
                <div className={styles.heroOfferVisual}>
                  <ItemVisualStage
                    id={spotlightItem.id}
                    name={spotlightItem.name}
                    kind={spotlightItem.kind}
                    palette={spotlightItem.palette}
                    accent={spotlightItem.accent}
                    playerName={playerName}
                    size="hero"
                  />
                </div>
              </section>
            )}

            {/* Single-row horizontal category filter strip */}
            <nav className={styles.shelfRail} aria-label="Store categories">
              {(
                [
                  ["ALL", "All"],
                  ["BACKGROUND", "Themes"],
                  ["SHARE_THEME", "Story"],
                  ["BADGE", "Badges"],
                  ["TITLE", "Titles"],
                  ["CHAT_FLAIR", "Flair"],
                  ["PITCH_THEME", "Pitch"],
                  ["FREEZE", "Freeze"],
                  ["PRESTIGE", "Prestige"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={styles.shelfTab}
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </button>
              ))}
            </nav>

            {/* Rarity-Graded Collectible Catalog Grid */}
            {(filter === "ALL" || filter === "FREEZE" || filteredCatalog.length > 0) && (
              <div className={styles.packGrid}>
                {(filter === "ALL" || filter === "FREEZE") && (
                  <article className={`${styles.packCard} ${styles.packFrost}`}>
                    <div
                      className={styles.stage}
                      style={{
                        background:
                          "radial-gradient(circle at 50% 42%, rgba(203,219,232,0.22), transparent 60%), linear-gradient(155deg, #162432, #09121b)",
                      }}
                      aria-hidden="true"
                    >
                      <div className={styles.freezeShieldStage}>
                        <FreezeShieldIcon size={36} />
                      </div>
                    </div>
                    <div className={styles.packBody}>
                      <div className={styles.packMetaRow}>
                        <span className={`${styles.rarityChip} ${styles.rarityRARE}`}>Utility</span>
                        <span className={styles.kindTag}>
                          Held {freezes}/{maxFreezes}
                        </span>
                      </div>
                      <h3 className={styles.packTitle}>Streak Freeze</h3>
                      <p className={styles.packDesc}>
                        Auto-saves your daily check-in streak if you miss 1 day.
                      </p>
                      <span className={styles.wherePill}>Shows on: Check-in Streak</span>
                      <div className={styles.packActions}>
                        <button
                          type="button"
                          className={styles.packBuyBtn}
                          disabled={busy || freezes >= maxFreezes || rewards.balance < freezePrice}
                          onClick={requestFreezePurchase}
                        >
                          {freezes >= maxFreezes ? (
                            `Max (${maxFreezes}/${maxFreezes})`
                          ) : rewards.balance < freezePrice ? (
                            `Need ${freezePrice - rewards.balance}`
                          ) : (
                            <>
                              <span>Buy ·</span>
                              <ArenaCoinIcon size={14} />
                              <span>{freezePrice}</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </article>
                )}

                {filteredCatalog.map((item) => {
                  const price = item.effectivePrice ?? item.price;
                  const shortfall = Math.max(0, price - rewards.balance);
                  const rarity = item.rarity ?? "COMMON";
                  const rarityAccent = cosmeticRarityAccent(rarity);
                  const isItemPreviewing =
                    (item.kind === "BACKGROUND" && previewBackground === item.id) ||
                    (item.kind === "BADGE" && previewBadge === item.id) ||
                    (item.kind === "TITLE" && previewTitle === item.id) ||
                    previewExtra?.id === item.id;
                  return (
                    <article
                      key={item.id}
                      data-rarity={rarity}
                      className={`${styles.packCard} ${styles[`pack_${rarity}`]} ${isItemPreviewing ? styles.packActive : ""}`}
                      style={
                        rarity === "LEGENDARY" && !isItemPreviewing
                          ? { boxShadow: `inset 0 1px 0 ${rarityAccent}66, 0 8px 24px ${rarityAccent}1f` }
                          : undefined
                      }
                    >
                      {item.onWeeklyDrop && (
                        <span className={styles.dropCornerBadge}>-{dropDiscount}% DROP</span>
                      )}
                      <ItemVisualStage
                        id={item.id}
                        name={item.name}
                        kind={item.kind}
                        palette={item.palette}
                        accent={item.accent}
                        playerName={playerName}
                      />
                      <div className={styles.packBody}>
                        <div className={styles.packMetaRow}>
                          <span className={`${styles.rarityChip} ${rarityClassName(rarity)}`}>
                            {rarityLabel(rarity)}
                          </span>
                          <span className={styles.kindTag}>{kindLabel(item.kind)}</span>
                        </div>
                        <h3 className={styles.packTitle}>{item.name}</h3>
                        <p className={styles.packDesc}>{item.description}</p>
                        <span className={styles.wherePill}>
                          Shows on: {itemPlacementLabel(item.kind)}
                        </span>
                        {item.onWeeklyDrop && price < item.price && (
                          <span className={styles.dropPriceNote}>
                            Was <s>{item.price}</s> coins
                          </span>
                        )}
                        <div className={styles.packActions}>
                          <button
                            type="button"
                            className={styles.packPreviewBtn}
                            onClick={() => previewItem(item)}
                            aria-label={`Preview ${item.name}`}
                          >
                            Preview
                          </button>
                          <button
                            type="button"
                            className={`${styles.packBuyBtn} ${item.equipped ? styles.packEquippedBtn : item.owned ? styles.packEquipBtn : ""}`}
                            disabled={busy || item.equipped || (!item.owned && shortfall > 0)}
                            onClick={() =>
                              item.owned
                                ? void act("equip", item.id)
                                : requestCosmeticPurchase(item)
                            }
                          >
                            {item.equipped ? (
                              "Equipped ✓"
                            ) : item.owned ? (
                              "Equip"
                            ) : shortfall > 0 ? (
                              `Need ${shortfall}`
                            ) : (
                              <>
                                <span>Buy ·</span>
                                <ArenaCoinIcon size={14} />
                                <span>{price}</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Trophy Prestige Honour Vault (Unbuyable Merit-Only Gallery) */}
            {(filter === "ALL" || filter === "PRESTIGE") && (
              <section className={styles.vaultSection} aria-label="Trophy Prestige Vault">
                <div className={styles.vaultHead}>
                  <div className={styles.vaultHeadCopy}>
                    <span className={styles.dropTag}>MERIT ONLY · NEVER FOR SALE</span>
                    <h2 className={styles.vaultTitle}>Trophy Prestige Vault</h2>
                    <p className={styles.vaultSub}>
                      Unbuyable collector honours forged exclusively through verified leagues, cups &amp; season awards.
                    </p>
                  </div>
                  {prestige && prestige.badges.length > 0 && (
                    <div className={styles.vaultCrestWrap}>
                      <PrestigeCrestRow
                        prestige={prestige}
                        max={5}
                        compact
                        className={styles.vaultCrestRow}
                      />
                    </div>
                  )}
                </div>

                <div className={styles.vaultGrid}>
                  {vaultItems.map((honour) => (
                    <article
                      key={honour.id}
                      className={`${styles.honourCard} ${honour.earned ? styles.honourCardEarned : ""}`}
                    >
                      <div className={styles.honourCardTop}>
                        <div
                          className={`${styles.honourEmblemRing} ${honour.earned ? styles.honourEmblemRingEarned : ""}`}
                          aria-hidden="true"
                        >
                          <PrestigeEmblem id={honour.id} size={42} />
                        </div>
                        <span
                          className={`${styles.honourStatusPill} ${honour.earned ? styles.honourStatusEarned : ""}`}
                        >
                          {honour.earned ? (
                            "EARNED"
                          ) : (
                            <>
                              <LockIcon size={11} />
                              <span>LOCKED</span>
                            </>
                          )}
                        </span>
                      </div>
                      <h3 className={styles.honourTitle}>{honour.name}</h3>
                      <p className={styles.honourReq}>{honour.requirement}</p>
                      {honour.bonus && <span className={styles.honourBonus}>Reward: {honour.bonus}</span>}
                      {honour.equippable ? (
                        <div className={styles.honourActions}>
                          <button
                            type="button"
                            className={styles.goldCta}
                            disabled={busy || !honour.earned || honour.equipped}
                            onClick={() => void act("equip", honour.id)}
                          >
                            {honour.equipped
                              ? "Equipped ✓"
                              : honour.earned
                                ? "Equip 24K Gold"
                                : "Win to Unlock"}
                          </button>
                          <button
                            type="button"
                            className={styles.ghostDarkBtn}
                            onClick={() => {
                              setPreviewBackground(honour.id);
                              setPreviewExtra(null);
                              setPreviewOpen(true);
                            }}
                          >
                            Preview
                          </button>
                        </div>
                      ) : honour.earned ? (
                        <span className={styles.honourBonus}>
                          Active on Card, Talk, Chats &amp; Rankings ✓
                        </span>
                      ) : null}
                    </article>
                  ))}
                </div>
              </section>
            )}

            {rewards.ledger.length > 0 && (
              <details className={`daily-ledger ${styles.ledgerCard}`}>
                <summary className={styles.ledgerSummary}>
                  <span>Recent coin activity</span>
                  <span className={styles.ledgerCount}>{rewards.ledger.length} entries</span>
                </summary>
                <ul className={styles.ledgerList}>
                  {rewards.ledger.map((entry) => (
                    <li key={entry.id} className={styles.ledgerRow}>
                      <span className={styles.ledgerMeta}>
                        <span className={styles.ledgerKind}>{ledgerKindLabel(entry.kind)}</span>
                        <small className={styles.ledgerDate}>
                          {new Date(entry.createdAt).toLocaleDateString("en-IN", {
                            timeZone: "Asia/Kolkata",
                            day: "numeric",
                            month: "short",
                          })}
                        </small>
                      </span>
                      <b
                        className={`${styles.ledgerDelta} ${
                          entry.delta > 0 ? styles.ledgerDeltaPos : styles.ledgerDeltaNeg
                        }`}
                      >
                        {entry.delta > 0 ? "+" : ""}
                        {entry.delta} coins
                      </b>
                      <span className={styles.ledgerBalance}>
                        Balance: {entry.balanceAfter.toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </div>

      {pendingPurchase && rewards && (
        <div
          className={styles.confirmBackdrop}
          role="presentation"
          onClick={() => {
            if (!busy) setPendingPurchase(null);
          }}
        >
          <div
            ref={confirmDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="store-confirm-title"
            data-testid="store-confirm-dialog"
            className={styles.confirmDialog}
            onClick={(event) => event.stopPropagation()}
          >
            <div className={styles.confirmStage}>
              {pendingPurchase.kind === "streak-freeze" ? (
                <div
                  className={styles.stage}
                  style={{
                    background:
                      "radial-gradient(circle at 50% 42%, rgba(203,219,232,0.22), transparent 60%), linear-gradient(155deg, #162432, #09121b)",
                  }}
                  aria-hidden="true"
                >
                  <div className={styles.freezeShieldStage}>
                    <FreezeShieldIcon size={36} />
                  </div>
                </div>
              ) : (
                <ItemVisualStage
                  id={pendingPurchase.item.id}
                  name={pendingPurchase.item.name}
                  kind={pendingPurchase.item.kind}
                  palette={pendingPurchase.item.palette}
                  accent={pendingPurchase.item.accent}
                  playerName={playerName}
                />
              )}
            </div>
            <div className={styles.confirmBody}>
              <div className={styles.confirmEyebrowRow}>
                <span className={styles.dropTag}>Confirm Purchase</span>
                {pendingPurchase.kind === "cosmetic" && (
                  <span
                    className={`${styles.rarityChip} ${rarityClassName(pendingPurchase.item.rarity)}`}
                  >
                    {rarityLabel(pendingPurchase.item.rarity)}
                  </span>
                )}
              </div>
              <h2 id="store-confirm-title" className={styles.confirmTitle}>
                {pendingPurchase.kind === "streak-freeze"
                  ? "Buy Streak Freeze?"
                  : `Unlock ${pendingPurchase.item.name}?`}
              </h2>
              <p className={styles.confirmSub}>
                {pendingPurchase.kind === "streak-freeze"
                  ? "Auto-protects your Daily Check-in streak if you miss 1 day."
                  : `Shows on: ${itemPlacementLabel(pendingPurchase.item.kind)}`}
              </p>
              <dl className={styles.confirmBreakdown}>
                <div>
                  <dt>Current balance</dt>
                  <dd>
                    <ArenaCoinIcon size={14} />
                    <span>{rewards.balance.toLocaleString()}</span>
                  </dd>
                </div>
                <div>
                  <dt>Cost</dt>
                  <dd className={styles.confirmCost}>
                    <span>−</span>
                    <ArenaCoinIcon size={14} />
                    <span>{pendingPurchase.price.toLocaleString()}</span>
                  </dd>
                </div>
                <div className={styles.confirmTotalRow}>
                  <dt>After purchase</dt>
                  <dd>
                    <ArenaCoinIcon size={14} />
                    <span>{Math.max(0, rewards.balance - pendingPurchase.price).toLocaleString()}</span>
                  </dd>
                </div>
              </dl>
              <div className={styles.confirmActions}>
                <button
                  ref={confirmCancelRef}
                  type="button"
                  className={styles.confirmCancelBtn}
                  disabled={busy}
                  onClick={() => setPendingPurchase(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.confirmBuyBtn}
                  disabled={busy}
                  onClick={confirmPendingPurchase}
                >
                  {busy ? (
                    "Buying..."
                  ) : (
                    <>
                      <span>Confirm ·</span>
                      <ArenaCoinIcon size={15} />
                      <span>{pendingPurchase.price}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
