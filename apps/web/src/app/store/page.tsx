"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "@/lib/api";
import { AppShell } from "@/components/app/app-shell";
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

type StoreFilter = "ALL" | CosmeticKind | "PRESTIGE";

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

type InspectTarget =
  | { mode: "card" }
  | { mode: "item"; itemId: string }
  | { mode: "prestige"; honourId: string };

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

const CATEGORY_TABS: ReadonlyArray<readonly [StoreFilter, string]> = [
  ["ALL", "All"],
  ["BACKGROUND", "Cards"],
  ["BADGE", "Badges"],
  ["TITLE", "Titles"],
  ["SHARE_THEME", "Story"],
  ["CHAT_FLAIR", "Flair"],
  ["PITCH_THEME", "Pitch"],
  ["PRESTIGE", "Vault"],
];

const HONOUR_VAULT_FALLBACK = [
  {
    id: "PRESTIGE_GOLD",
    matchKeys: ["prestige_gold", "ballon_winner", "24k", "arena gold"],
    title: "24K Arena Gold",
    kind: "BACKGROUND" as const,
    requirement: "Win a Ballon season (#1) or Best Player.",
    description: "Unbuyable winner-only gold collector card awarded purely on merit.",
    bonus: "+500 Coins",
    equippable: true,
    check: (p?: PlayerExperience["prestige"]) =>
      (p?.ballonWins ?? 0) > 0 || Boolean(p?.canEquipLegendGold),
  },
  {
    id: "PRESTIGE_CHAMPION",
    matchKeys: ["tournament_champion", "prestige_champion", "champion", "crown"],
    title: "Champion's Crown",
    kind: "BADGE" as const,
    requirement: "Win an official FC ARENA tournament.",
    description: "Imperial sovereign crest unlocked strictly by lifting a trophy.",
    bonus: "+200 Coins",
    equippable: false,
    check: (p?: PlayerExperience["prestige"]) => (p?.championships ?? 0) > 0,
  },
  {
    id: "PRESTIGE_BOOT",
    matchKeys: ["golden_boot", "prestige_boot", "boot", "striker"],
    title: "Molten Striker Boot",
    kind: "BADGE" as const,
    requirement: "Finish as Golden Boot winner.",
    description: "Forged amber-crimson finisher mark earned by top scorers.",
    bonus: "+150 Coins",
    equippable: false,
    check: (p?: PlayerExperience["prestige"]) => (p?.goldenBoots ?? 0) > 0,
  },
  {
    id: "PRESTIGE_GLOVE",
    matchKeys: ["golden_glove", "prestige_glove", "glove", "wall"],
    title: "Glacier Wall Glove",
    kind: "BADGE" as const,
    requirement: "Finish as Golden Glove winner.",
    description: "Crystalline cyan goalkeeper crest reserved for elite defenses.",
    bonus: "+150 Coins",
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
    bonus: "+250 / +150",
    equippable: false,
    check: (p?: PlayerExperience["prestige"]) => (p?.ballonPodiums ?? 0) > 0,
  },
] as const;

function ArenaCoinIcon({ size = 16 }: { size?: number }) {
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

function FreezeShieldIcon({ size = 18 }: { size?: number }) {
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

function LockIcon({ size = 10 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.8" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.2 7V5.1a2.8 2.8 0 015.6 0V7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function EyeIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="2.8" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

function CloseIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.2 8.4l3 3 6.6-6.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function compactKindLabel(kind: CosmeticKind): string {
  switch (kind) {
    case "BACKGROUND":
      return "Card Skin";
    case "SHARE_THEME":
      return "Story";
    default:
      return kindLabel(kind);
  }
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
        cta: "View Card →",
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

function rarityTagClassName(rarity?: CosmeticRarity) {
  if (rarity === "LEGENDARY") return styles.artRarityLEGENDARY;
  if (rarity === "EPIC") return styles.artRarityEPIC;
  if (rarity === "RARE") return styles.artRarityRARE;
  return "";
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
  if (!iso) return "Ends Sun IST";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Ends Sun IST";
  const formatted = date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return `Ends ${formatted}`;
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
  const isHero = size === "hero";

  if (kind === "BACKGROUND") {
    return (
      <div
        className={`${styles.stage} ${isHero ? styles.stageHero : ""}`}
        style={{
          background: `radial-gradient(circle at 68% 24%, ${edge}52, transparent 58%), linear-gradient(145deg, ${c1}, ${c2})`,
        }}
        aria-hidden="true"
      >
        <div
          className={`${styles.artCard} ${isHero ? styles.artCardHero : ""}`}
          style={{
            borderColor: `${edge}cc`,
            background: `linear-gradient(155deg, ${c1} 0%, #091119 100%)`,
          }}
        >
          <span className={styles.artGloss} />
          <span className={styles.artCornerTicks} style={{ borderColor: `${edge}44` }} />
          <div className={styles.artCardTop}>
            <span className={styles.artCardOvr} style={{ color: edge }}>
              99
            </span>
            <span className={styles.artCardInitials} style={{ color: edge }}>
              {initials}
            </span>
          </div>
          <span className={styles.artCardEmblem}>
            <StoreBadgeEmblem id={id} size={isHero ? 44 : 34} />
          </span>
          <span className={styles.artCardName}>{shortName}</span>
        </div>
      </div>
    );
  }

  if (kind === "SHARE_THEME") {
    return (
      <div
        className={`${styles.stage} ${isHero ? styles.stageHero : ""}`}
        style={{
          background: `radial-gradient(circle at 38% 24%, ${edge}44, transparent 58%), linear-gradient(155deg, ${c1}, ${c2})`,
        }}
        aria-hidden="true"
      >
        <div
          className={`${styles.artStory} ${isHero ? styles.artStoryHero : ""}`}
          style={{
            borderColor: `${edge}cc`,
            background: `linear-gradient(180deg, ${c1} 0%, #080f18 100%)`,
          }}
        >
          <span className={styles.artGloss} />
          <span className={styles.artStoryBrand} style={{ color: edge }}>
            FC ARENA
          </span>
          <StoreBadgeEmblem id={id} size={isHero ? 32 : 26} />
          <span className={styles.artStoryScore}>3 — 1</span>
          <span className={styles.artStoryBar} style={{ background: edge }} />
        </div>
      </div>
    );
  }

  if (kind === "CHAT_FLAIR") {
    return (
      <div
        className={`${styles.stage} ${isHero ? styles.stageHero : ""}`}
        style={{
          background: `radial-gradient(circle at 50% 48%, ${edge}3a, transparent 64%), linear-gradient(145deg, ${c1}, #080f18)`,
        }}
        aria-hidden="true"
      >
        <div
          className={`${styles.artFlairBubble} ${isHero ? styles.artFlairBubbleHero : ""}`}
          style={{ borderColor: `${edge}99` }}
        >
          <div className={styles.artFlairHead}>
            <span className={styles.artFlairAvatar} style={{ borderColor: edge }}>
              {initials}
            </span>
            <span className={styles.artFlairName}>{shortName}</span>
          </div>
          <div className={styles.artFlairFoot}>
            <FlairTag chatFlair={id} compact />
            <span className={styles.artFlairLine} />
          </div>
        </div>
      </div>
    );
  }

  if (kind === "PITCH_THEME") {
    const pitch = pitchSurfacePalette(id);
    return (
      <div
        className={`${styles.stage} ${isHero ? styles.stageHero : ""}`}
        style={{
          background: `radial-gradient(circle at 50% 48%, ${pitch.line}2c, transparent 64%), linear-gradient(155deg, ${c1}, ${c2})`,
        }}
        aria-hidden="true"
      >
        <div
          className={`${styles.artPitch} ${isHero ? styles.artPitchHero : ""}`}
          style={{ background: pitch.bg, borderColor: `${pitch.line}cc`, color: pitch.line }}
        >
          <span className={styles.artPitchMid} style={{ background: `${pitch.line}90` }} />
          <span className={styles.artPitchBoxL} />
          <span className={styles.artPitchBoxR} />
          <span className={styles.artPitchCircle} />
          <span className={styles.artPitchDot} style={{ left: "22%", top: "24%", background: pitch.line }} />
          <span className={styles.artPitchDot} style={{ left: "22%", bottom: "24%", background: pitch.line }} />
          <span className={styles.artPitchDot} style={{ left: "50%", top: "50%", transform: "translate(-50%,-50%)", background: pitch.line }} />
          <span className={styles.artPitchDot} style={{ right: "22%", top: "28%", background: pitch.line }} />
          <span className={styles.artPitchDot} style={{ right: "22%", bottom: "28%", background: pitch.line }} />
        </div>
      </div>
    );
  }

  if (kind === "TITLE") {
    return (
      <div
        className={`${styles.stage} ${isHero ? styles.stageHero : ""}`}
        style={{
          background: `radial-gradient(circle at 50% 44%, ${edge}3c, transparent 64%), linear-gradient(145deg, ${c1}, #080f18)`,
        }}
        aria-hidden="true"
      >
        <div
          className={`${styles.artTitlePlaque} ${isHero ? styles.artTitlePlaqueHero : ""}`}
          style={{ borderColor: `${edge}cc`, color: edge }}
        >
          <StoreBadgeEmblem id={id} size={isHero ? 26 : 22} />
          <strong>{name}</strong>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`${styles.stage} ${isHero ? styles.stageHero : ""}`}
      style={{
        background: `radial-gradient(circle at 50% 48%, ${edge}4a, transparent 62%), linear-gradient(145deg, ${c1}, #080f18)`,
      }}
      aria-hidden="true"
    >
      <div
        className={`${styles.artBadgeHalo} ${isHero ? styles.artBadgeHaloHero : ""}`}
        style={{ borderColor: `${edge}cc` }}
      >
        <StoreBadgeEmblem id={id} size={isHero ? 64 : 52} />
      </div>
    </div>
  );
});

export default function ArenaStorePage() {
  const router = useRouter();
  const fantasyEnabled = useFantasyAvailability();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [career, setCareer] = useState<CareerSnapshot | null>(null);
  const [experience, setExperience] = useState<PlayerExperience | null>(null);
  const [rewards, setRewards] = useState<DailyRewardsData | null>(null);
  const [filter, setFilter] = useState<StoreFilter>("ALL");
  const [inspectTarget, setInspectTarget] = useState<InspectTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ text: string; href?: string; cta?: string } | null>(null);
  const [pendingPurchase, setPendingPurchase] = useState<PendingPurchase | null>(null);

  const pendingRef = useRef(false);
  const confirmDialogRef = useRef<HTMLDivElement | null>(null);
  const confirmCancelRef = useRef<HTMLButtonElement | null>(null);
  const confirmReturnFocusRef = useRef<HTMLElement | null>(null);
  const sheetPanelRef = useRef<HTMLDivElement | null>(null);
  const sheetCloseRef = useRef<HTMLButtonElement | null>(null);
  const sheetReturnFocusRef = useRef<HTMLElement | null>(null);

  // Lock body scroll when either modal/sheet is open
  useEffect(() => {
    if (!inspectTarget && !pendingPurchase) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [inspectTarget, pendingPurchase]);

  // Focus trap & Escape for Confirm Purchase dialog (topmost layer)
  useEffect(() => {
    if (!pendingPurchase) return;
    confirmReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
      confirmReturnFocusRef.current?.focus?.();
    };
  }, [pendingPurchase]);

  // Focus trap & Escape for Quick-Inspect Sheet (yields to Confirm Dialog when stacked)
  const hasPendingPurchase = Boolean(pendingPurchase);
  const hasInspectTarget = Boolean(inspectTarget);

  useEffect(() => {
    if (!hasInspectTarget) return;
    sheetReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      sheetCloseRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(focusTimer);
      sheetReturnFocusRef.current?.focus?.();
    };
  }, [hasInspectTarget]);

  useEffect(() => {
    if (!hasInspectTarget || hasPendingPurchase) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setInspectTarget(null);
        return;
      }
      if (event.key === "Tab" && sheetPanelRef.current) {
        const focusables = Array.from(
          sheetPanelRef.current.querySelectorAll<HTMLElement>(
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
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [hasInspectTarget, hasPendingPurchase]);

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
              ? {
                  text: `You already own this item — shown on ${dest.label}.`,
                  href: dest.href,
                  cta: dest.cta,
                }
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

  const prestige = rewards?.prestige ?? experience?.prestige;
  const playerName = user?.player?.identity?.inGameName || user?.fullName || "Player";
  const playerInitials = graphemeInitials(playerName, 2);

  const freezes = rewards?.streakFreezes ?? 0;
  const maxFreezes = rewards?.maxStreakFreezes ?? 3;
  const freezePrice = rewards?.streakFreezePrice ?? 100;
  const dropDiscount = rewards?.weeklyDrop?.discountPercent ?? 20;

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

  const spotlightItem = useMemo(() => {
    if (!rewards?.catalog.length) return null;
    if (rewards.weeklyDrop) {
      const found = rewards.catalog.find((item) => item.id === rewards.weeklyDrop?.itemId);
      if (found) return found;
    }
    return rewards.catalog.find((item) => item.rarity === "LEGENDARY") ?? rewards.catalog[0];
  }, [rewards]);

  const filteredCatalog = useMemo(() => {
    const items = rewards?.catalog ?? [];
    if (filter === "PRESTIGE") return [];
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

  const inspectedItem = useMemo(() => {
    if (!inspectTarget || inspectTarget.mode !== "item" || !rewards) return null;
    return rewards.catalog.find((entry) => entry.id === inspectTarget.itemId) ?? null;
  }, [inspectTarget, rewards]);

  const inspectedHonour = useMemo(() => {
    if (!inspectTarget || inspectTarget.mode !== "prestige") return null;
    return vaultItems.find((entry) => entry.id === inspectTarget.honourId) ?? null;
  }, [inspectTarget, vaultItems]);

  const hasEquippedResets =
    rewards &&
    (rewards.cosmetics.background !== "CLASSIC" ||
      Boolean(rewards.cosmetics.badge) ||
      Boolean(rewards.cosmetics.title) ||
      Boolean(rewards.cosmetics.shareTheme && rewards.cosmetics.shareTheme !== "CLASSIC") ||
      Boolean(rewards.cosmetics.chatFlair) ||
      Boolean(rewards.cosmetics.pitchTheme && rewards.cosmetics.pitchTheme !== "CLASSIC"));

  const sheetCardCosmetics = useMemo(() => {
    const base = {
      background: rewards?.cosmetics.background ?? experience?.cosmetics?.background ?? "CLASSIC",
      badge: rewards?.cosmetics.badge ?? experience?.cosmetics?.badge ?? null,
      title: rewards?.cosmetics.title ?? experience?.cosmetics?.title ?? null,
    };
    if (inspectedHonour) {
      return {
        ...base,
        background:
          inspectedHonour.kind === "BACKGROUND" ? inspectedHonour.id : base.background,
        badge: inspectedHonour.kind === "BADGE" ? inspectedHonour.id : base.badge,
      };
    }
    if (inspectedItem) {
      return {
        ...base,
        background:
          inspectedItem.kind === "BACKGROUND" ? inspectedItem.id : base.background,
        badge: inspectedItem.kind === "BADGE" ? inspectedItem.id : base.badge,
        title: inspectedItem.kind === "TITLE" ? inspectedItem.id : base.title,
      };
    }
    return base;
  }, [rewards, experience, inspectedHonour, inspectedItem]);

  const inspectedDest = inspectedItem
    ? perkDestination(inspectedItem.kind, fantasyEnabled)
    : inspectedHonour
      ? perkDestination(inspectedHonour.kind, fantasyEnabled)
      : { label: "Profile Card", short: "Profile", href: "/experience", cta: "Open Profile →" };

  return (
    <AppShell currentUser={user || undefined}>
      <div className={styles.page}>
        {/* Ultra-Compact Single-Row Shop Bar */}
        <header className={styles.shopHeader}>
          <div className={styles.shopBar}>
            <h1 className={styles.shopTitle}>Arena Store</h1>
            <div className={styles.shopBarActions}>
              <div className={styles.coinPill} aria-label={`Arena Coins balance: ${rewards ? rewards.balance : "loading"}`}>
                <ArenaCoinIcon size={17} />
                <strong>{rewards ? rewards.balance.toLocaleString() : "—"}</strong>
              </div>
              <Link
                href="/experience#daily-check-in"
                className={`${styles.checkinPill} ${rewards && !rewards.claimedToday ? styles.checkinPillReady : ""}`}
              >
                {rewards && !rewards.claimedToday && <span className={styles.checkinDot} aria-hidden="true" />}
                <span>{rewards && !rewards.claimedToday ? "Claim +" : "Check-in"}</span>
              </Link>
            </div>
          </div>
          <div className={styles.metaRow}>
            <span className={styles.metaStats}>
              <span>{rewards ? `${rewards.streak}d streak` : "— streak"}</span>
              <span className={styles.metaSep} aria-hidden="true">·</span>
              <span>
                {freezes}/{maxFreezes} freeze shields
              </span>
            </span>
            <button
              type="button"
              className={styles.metaCardLink}
              onClick={() => setInspectTarget({ mode: "card" })}
              disabled={!user || !career || !rewards}
            >
              My Card →
            </button>
          </div>
        </header>

        {error && (
          <div role="alert" className={`${styles.notice} ${styles.noticeError} ${styles.noticeRow}`}>
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadAll()}
              className={styles.retryBtn}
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

        {!error && (!user || !career || !rewards) ? (
          <div className={styles.shopGrid} role="status" aria-label="Loading Arena Store">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <div key={idx} className={styles.skeletonCard} />
            ))}
          </div>
        ) : !user || !career || !rewards ? null : (
          <>
            {/* Compact Horizontal Featured Hero Banner (Always 2-col even at 360px!) */}
            {spotlightItem && (() => {
              const spotPrice = spotlightItem.effectivePrice ?? spotlightItem.price;
              const spotShort = Math.max(0, spotPrice - rewards.balance);
              return (
                <section className={styles.heroBanner} aria-label="Featured Store Offer">
                  <span className={styles.heroSheen} aria-hidden="true" />
                  <div className={styles.heroCopy}>
                    <div className={styles.heroBadges}>
                      <span className={styles.dropPill}>
                        {rewards.weeklyDrop?.active
                          ? `-${dropDiscount}% DROP`
                          : "FEATURED"}
                      </span>
                      {spotlightItem.rarity && spotlightItem.rarity !== "COMMON" && (
                        <span className={styles.heroRarity}>
                          {rarityLabel(spotlightItem.rarity)}
                        </span>
                      )}
                    </div>
                    <h2 className={styles.heroTitle}>{spotlightItem.name}</h2>
                    {rewards.weeklyDrop?.active && spotPrice < spotlightItem.price && (
                      <span className={styles.heroStrike}>
                        Was <s>{spotlightItem.price}</s> · {formatDropEndIst(rewards.weeklyDrop.endsAt)}
                      </span>
                    )}
                    <div className={styles.heroActions}>
                      <button
                        type="button"
                        className={`${styles.heroCta} ${spotlightItem.equipped ? styles.heroCtaEquipped : ""}`}
                        disabled={busy || spotlightItem.equipped || (!spotlightItem.owned && spotShort > 0)}
                        onClick={() =>
                          spotlightItem.owned
                            ? void act("equip", spotlightItem.id)
                            : requestCosmeticPurchase(spotlightItem)
                        }
                      >
                        {spotlightItem.equipped ? (
                          <>
                            <CheckIcon size={13} />
                            <span>Equipped</span>
                          </>
                        ) : spotlightItem.owned ? (
                          "Equip"
                        ) : spotShort > 0 ? (
                          `Need ${spotShort}`
                        ) : (
                          <>
                            <span>Buy ·</span>
                            <ArenaCoinIcon size={14} />
                            <span>{spotPrice}</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        className={styles.heroInspectBtn}
                        onClick={() => setInspectTarget({ mode: "item", itemId: spotlightItem.id })}
                        aria-label={`Inspect ${spotlightItem.name}`}
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    className={styles.heroArtBtn}
                    onClick={() => setInspectTarget({ mode: "item", itemId: spotlightItem.id })}
                    aria-label={`Preview ${spotlightItem.name}`}
                  >
                    <ItemVisualStage
                      id={spotlightItem.id}
                      name={spotlightItem.name}
                      kind={spotlightItem.kind}
                      palette={spotlightItem.palette}
                      accent={spotlightItem.accent}
                      playerName={playerName}
                      size="hero"
                    />
                  </button>
                </section>
              );
            })()}

            {/* Single Clean Scrollable Category Pill Row */}
            <nav className={styles.categoryRail} aria-label="Store categories">
              {CATEGORY_TABS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={styles.categoryPill}
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </button>
              ))}
            </nav>

            {/* Visual-First Shop Grid (2 mobile / 3 tablet / 4 desktop, Streak Freeze excluded) */}
            {filteredCatalog.length > 0 && (
              <div className={styles.shopGrid}>
                {filteredCatalog.map((item) => {
                  const price = item.effectivePrice ?? item.price;
                  const shortfall = Math.max(0, price - rewards.balance);
                  const rarity = item.rarity ?? "COMMON";
                  const rarityAccent = cosmeticRarityAccent(rarity);
                  const isActive =
                    inspectTarget?.mode === "item" && inspectTarget.itemId === item.id;
                  return (
                    <article
                      key={item.id}
                      data-rarity={rarity}
                      className={`${styles.shopCard} ${styles[`shopCard_${rarity}`]} ${isActive ? styles.shopCardActive : ""}`}
                      style={
                        rarity === "LEGENDARY" && !isActive
                          ? { boxShadow: `inset 0 1px 0 ${rarityAccent}55, 0 8px 22px ${rarityAccent}1a` }
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        className={styles.cardInspectBtn}
                        onClick={() => setInspectTarget({ mode: "item", itemId: item.id })}
                        aria-label={`Inspect ${item.name}`}
                      >
                        <div className={styles.cardStageWrap}>
                          {item.onWeeklyDrop ? (
                            <span className={`${styles.artTagLeft} ${styles.artTagDrop}`}>
                              -{dropDiscount}%
                            </span>
                          ) : item.equipped ? (
                            <span className={`${styles.artTagLeft} ${styles.artTagEquipped}`}>
                              Equipped
                            </span>
                          ) : item.owned ? (
                            <span className={`${styles.artTagLeft} ${styles.artTagOwned}`}>
                              Owned
                            </span>
                          ) : null}

                          {rarity !== "COMMON" && (
                            <span className={`${styles.artTagRarity} ${rarityTagClassName(rarity)}`}>
                              {rarityLabel(rarity)}
                            </span>
                          )}

                          <ItemVisualStage
                            id={item.id}
                            name={item.name}
                            kind={item.kind}
                            palette={item.palette}
                            accent={item.accent}
                            playerName={playerName}
                          />
                        </div>
                        <div className={styles.cardInfo}>
                          <h3 className={styles.cardTitle}>{item.name}</h3>
                          <div className={styles.cardSubRow}>
                            <span className={styles.cardKind}>{compactKindLabel(item.kind)}</span>
                            {item.onWeeklyDrop && price < item.price && (
                              <s className={styles.cardStrike}>{item.price}</s>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className={styles.cardFooter}>
                        <button
                          type="button"
                          className={`${styles.cardCta} ${
                            item.equipped
                              ? styles.cardCtaEquipped
                              : item.owned
                                ? styles.cardCtaEquip
                                : ""
                          }`}
                          disabled={busy || item.equipped || (!item.owned && shortfall > 0)}
                          onClick={() =>
                            item.owned
                              ? void act("equip", item.id)
                              : requestCosmeticPurchase(item)
                          }
                          aria-label={
                            item.equipped
                              ? `${item.name} equipped`
                              : item.owned
                                ? `Equip ${item.name}`
                                : shortfall > 0
                                  ? `Need ${shortfall} more coins for ${item.name}`
                                  : `Buy ${item.name} for ${price} coins`
                          }
                        >
                          {item.equipped ? (
                            <>
                              <CheckIcon size={12} />
                              <span>Equipped</span>
                            </>
                          ) : item.owned ? (
                            "Equip"
                          ) : shortfall > 0 ? (
                            `Need ${shortfall}`
                          ) : (
                            <>
                              <span>Buy ·</span>
                              <ArenaCoinIcon size={13} />
                              <span>{price}</span>
                            </>
                          )}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Slim 1-Row Streak Freeze Utility Strip (outside cosmetic grid -> zero orphan slot!) */}
            {filter === "ALL" && (
              <section className={styles.freezeStrip} aria-label="Streak Freeze utility">
                <div className={styles.freezeLeft}>
                  <div className={styles.freezeBadge} aria-hidden="true">
                    <FreezeShieldIcon size={21} />
                  </div>
                  <div className={styles.freezeCopy}>
                    <div className={styles.freezeTitleRow}>
                      <h2 className={styles.freezeTitle}>Streak Freeze</h2>
                      <span className={styles.freezeCountPill}>
                        {freezes}/{maxFreezes} held
                      </span>
                    </div>
                    <p className={styles.freezeSub}>Saves 1 missed day</p>
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.freezeBtn}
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
                      <ArenaCoinIcon size={13} />
                      <span>{freezePrice}</span>
                    </>
                  )}
                </button>
              </section>
            )}

            {/* Trophy Prestige Vault — Horizontal Rail on Mobile / 5-Column Grid on Desktop */}
            {(filter === "ALL" || filter === "PRESTIGE") && (
              <section className={styles.vaultSection} aria-label="Trophy Prestige Vault">
                <div className={styles.vaultHead}>
                  <div className={styles.vaultHeadCopy}>
                    <span className={styles.vaultEyebrow}>Merit Only</span>
                    <h2 className={styles.vaultTitle}>Trophy Prestige Vault</h2>
                  </div>
                  {prestige && prestige.badges.length > 0 && (
                    <PrestigeCrestRow
                      prestige={prestige}
                      max={5}
                      compact
                      className={styles.vaultCrestRow}
                    />
                  )}
                </div>

                <div className={styles.vaultRail}>
                  {vaultItems.map((honour) => (
                    <article
                      key={honour.id}
                      className={`${styles.honourCard} ${honour.earned ? styles.honourCardEarned : ""}`}
                    >
                      <div
                        className={`${styles.honourPedestal} ${honour.earned ? styles.honourPedestalEarned : ""}`}
                        aria-hidden="true"
                      >
                        <PrestigeEmblem id={honour.id} size={52} />
                      </div>
                      <span
                        className={`${styles.honourStatus} ${honour.earned ? styles.honourStatusEarned : ""}`}
                      >
                        {honour.earned ? (
                          "EARNED"
                        ) : (
                          <>
                            <LockIcon size={10} />
                            <span>LOCKED</span>
                          </>
                        )}
                      </span>
                      <h3 className={styles.honourTitle}>{honour.name}</h3>
                      <p className={styles.honourReq}>{honour.requirement}</p>

                      <div className={styles.honourFooter}>
                        {honour.equippable ? (
                          <div className={styles.honourActionRow}>
                            <button
                              type="button"
                              className={`${styles.honourEquipBtn} ${honour.equipped ? styles.honourEquipBtnActive : ""}`}
                              disabled={busy || !honour.earned || honour.equipped}
                              onClick={() => void act("equip", honour.id)}
                            >
                              {honour.equipped
                                ? "Equipped ✓"
                                : honour.earned
                                  ? "Equip"
                                  : "Win to Unlock"}
                            </button>
                            <button
                              type="button"
                              className={styles.honourPreviewBtn}
                              onClick={() =>
                                setInspectTarget({ mode: "prestige", honourId: honour.id })
                              }
                              aria-label={`Preview ${honour.name}`}
                            >
                              <EyeIcon size={16} />
                            </button>
                          </div>
                        ) : honour.earned ? (
                          <span className={styles.honourActiveTag}>Active everywhere ✓</span>
                        ) : honour.bonus ? (
                          <span className={styles.honourBonus}>{honour.bonus}</span>
                        ) : null}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {/* Collapsible Coin Ledger */}
            {rewards.ledger.length > 0 && (
              <details className={styles.ledgerCard}>
                <summary className={styles.ledgerSummary}>
                  <span>Recent coin activity</span>
                  <span className={styles.ledgerCount}>
                    {rewards.ledger.length === 1 ? "1 entry" : `${rewards.ledger.length} entries`}
                  </span>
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

      {/* Quick-Inspect & Live Preview Sheet (Bottom Sheet mobile / Modal desktop) */}
      {typeof document !== "undefined" && inspectTarget && user && career && rewards && (() => {
        const showExtraPreview =
          inspectedItem &&
          (inspectedItem.kind === "CHAT_FLAIR" ||
            inspectedItem.kind === "SHARE_THEME" ||
            inspectedItem.kind === "PITCH_THEME");
        const sheetTitle = inspectedItem
          ? inspectedItem.name
          : inspectedHonour
            ? inspectedHonour.name
            : "My Player Card";
        const sheetDesc = inspectedItem
          ? inspectedItem.description
          : inspectedHonour
            ? `${inspectedHonour.description} Requirement: ${inspectedHonour.requirement}`
            : "Your live Arena card with equipped skins, badges, titles, and earned competitive honours.";
        const sheetRarity = inspectedItem?.rarity;
        const itemPrice = inspectedItem
          ? inspectedItem.effectivePrice ?? inspectedItem.price
          : 0;
        const itemShort = inspectedItem ? Math.max(0, itemPrice - rewards.balance) : 0;

        return createPortal(
          <div className={styles.overlayRoot}>
          <div
            className={styles.sheetBackdrop}
            role="presentation"
            onClick={() => {
              if (!pendingPurchase) setInspectTarget(null);
            }}
          >
            <div
              ref={sheetPanelRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="store-inspect-title"
              data-testid="store-inspect-dialog"
              className={styles.sheetPanel}
              onClick={(event) => event.stopPropagation()}
            >
              <span className={styles.sheetGrabber} aria-hidden="true" />
              <div className={styles.sheetHeader}>
                <div className={styles.sheetHeaderCopy}>
                  <div className={styles.sheetBadgeRow}>
                    {inspectedItem ? (
                      <>
                        {sheetRarity && sheetRarity !== "COMMON" && (
                          <span className={styles.sheetRarityPill}>
                            {rarityLabel(sheetRarity)}
                          </span>
                        )}
                        {inspectedItem.onWeeklyDrop && (
                          <span className={styles.dropPill}>-{dropDiscount}% DROP</span>
                        )}
                        <span className={styles.cardKind}>{kindLabel(inspectedItem.kind)}</span>
                      </>
                    ) : inspectedHonour ? (
                      <>
                        <span className={styles.sheetRarityPill}>Merit Only</span>
                        <span className={styles.cardKind}>
                          {inspectedHonour.earned ? "Earned" : "Locked"}
                        </span>
                      </>
                    ) : (
                      <span className={styles.sheetRarityPill}>Live Equipped Look</span>
                    )}
                  </div>
                  <h2 id="store-inspect-title" className={styles.sheetTitle}>
                    {sheetTitle}
                  </h2>
                </div>
                <button
                  ref={sheetCloseRef}
                  type="button"
                  className={styles.sheetCloseBtn}
                  onClick={() => setInspectTarget(null)}
                  aria-label="Close preview"
                >
                  <CloseIcon size={18} />
                </button>
              </div>

              <div className={styles.sheetScroll}>
                {showExtraPreview && inspectedItem ? (
                  <div className={styles.sheetExtraStage}>
                    {inspectedItem.kind === "CHAT_FLAIR" && (
                      <div className={styles.sheetTalkMock}>
                        <span className={styles.sheetTalkAvatar}>{playerInitials}</span>
                        <div className={styles.sheetTalkContent}>
                          <div className={styles.sheetTalkTop}>
                            <span className={styles.sheetTalkName}>{playerName}</span>
                            <FlairTag chatFlair={inspectedItem.id} />
                          </div>
                          <p className={styles.sheetTalkLine}>
                            Ready for tonight&apos;s knockout fixture — let&apos;s keep the streak alive.
                          </p>
                        </div>
                      </div>
                    )}

                    {inspectedItem.kind === "SHARE_THEME" && (
                      <div
                        className={styles.sheetStoryPoster}
                        style={{
                          borderColor: `${inspectedItem.accent ?? cosmeticAccent(inspectedItem.id) ?? "#d9b977"}aa`,
                          background: `linear-gradient(165deg, ${(inspectedItem.palette ?? cosmeticPalette(inspectedItem.id))[0]}, ${(inspectedItem.palette ?? cosmeticPalette(inspectedItem.id))[1]})`,
                        }}
                      >
                        <div
                          className={styles.sheetStoryTop}
                          style={{
                            color: inspectedItem.accent ?? cosmeticAccent(inspectedItem.id) ?? "#d9b977",
                          }}
                        >
                          <span>FC ARENA</span>
                          <span>Story Poster</span>
                        </div>
                        <p className={styles.sheetStoryName}>{playerName}</p>
                        <div className={styles.sheetStoryStats}>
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

                    {inspectedItem.kind === "PITCH_THEME" && (() => {
                      const pitch = pitchSurfacePalette(inspectedItem.id);
                      return (
                        <div
                          className={styles.sheetPitchBoard}
                          style={{
                            background: pitch.bg,
                            borderColor: `${pitch.line}aa`,
                            color: pitch.line,
                          }}
                        >
                          <span className={styles.sheetPitchLine} style={{ background: `${pitch.line}88` }} />
                          <span className={styles.sheetPitchCircle} />
                          <div className={styles.sheetPitchCaptain}>
                            <span
                              className={styles.sheetPitchShirt}
                              style={{ borderColor: pitch.line }}
                            >
                              {playerInitials}
                            </span>
                            <span className={styles.sheetPitchTag}>{playerName}</span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <>
                    <div className={styles.sheetCardWrap}>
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
                                  ...sheetCardCosmetics,
                                },
                                prestige,
                              }
                            : null
                        }
                      />
                    </div>
                    {prestige && prestige.badges.length > 0 && (
                      <div className={styles.sheetCrestWrap}>
                        <PrestigeCrestRow prestige={prestige} max={5} compact />
                      </div>
                    )}
                  </>
                )}

                <p className={styles.sheetDesc}>{sheetDesc}</p>

                <div className={styles.sheetMetaList}>
                  <span className={styles.sheetWherePill}>
                    Shows on: {inspectedItem
                      ? itemPlacementLabel(inspectedItem.kind)
                      : inspectedHonour
                        ? itemPlacementLabel(inspectedHonour.kind)
                        : "Profile · Dashboard · Share"}
                  </span>
                  {inspectedItem?.onWeeklyDrop && itemPrice < inspectedItem.price && (
                    <span className={styles.sheetDropNote}>
                      Was <s>{inspectedItem.price}</s> · {formatDropEndIst(rewards.weeklyDrop?.endsAt)}
                    </span>
                  )}
                </div>

                {inspectTarget.mode === "card" && hasEquippedResets && (
                  <div className={styles.sheetResetRow}>
                    {rewards.cosmetics.background !== "CLASSIC" && (
                      <button
                        type="button"
                        className={styles.sheetResetBtn}
                        disabled={busy}
                        onClick={() => void act("equip", "CLASSIC")}
                      >
                        Classic theme
                      </button>
                    )}
                    {rewards.cosmetics.badge && (
                      <button
                        type="button"
                        className={styles.sheetResetBtn}
                        disabled={busy}
                        onClick={() => void act("equip", "NONE_BADGE")}
                      >
                        Clear badge
                      </button>
                    )}
                    {rewards.cosmetics.title && (
                      <button
                        type="button"
                        className={styles.sheetResetBtn}
                        disabled={busy}
                        onClick={() => void act("equip", "NONE_TITLE")}
                      >
                        Clear title
                      </button>
                    )}
                    {rewards.cosmetics.shareTheme && rewards.cosmetics.shareTheme !== "CLASSIC" && (
                      <button
                        type="button"
                        className={styles.sheetResetBtn}
                        disabled={busy}
                        onClick={() => void act("equip", "CLASSIC_SHARE")}
                      >
                        Classic story
                      </button>
                    )}
                    {rewards.cosmetics.chatFlair && (
                      <button
                        type="button"
                        className={styles.sheetResetBtn}
                        disabled={busy}
                        onClick={() => void act("equip", "NONE_FLAIR")}
                      >
                        Clear flair
                      </button>
                    )}
                    {rewards.cosmetics.pitchTheme && rewards.cosmetics.pitchTheme !== "CLASSIC" && (
                      <button
                        type="button"
                        className={styles.sheetResetBtn}
                        disabled={busy}
                        onClick={() => void act("equip", "CLASSIC_PITCH")}
                      >
                        Classic pitch
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className={styles.sheetFooter}>
                {inspectedItem ? (
                  <>
                    <button
                      type="button"
                      className={`${styles.sheetPrimaryBtn} ${inspectedItem.equipped ? styles.sheetPrimaryBtnEquipped : ""}`}
                      disabled={busy || inspectedItem.equipped || (!inspectedItem.owned && itemShort > 0)}
                      onClick={() =>
                        inspectedItem.owned
                          ? void act("equip", inspectedItem.id)
                          : requestCosmeticPurchase(inspectedItem)
                      }
                    >
                      {inspectedItem.equipped ? (
                        <>
                          <CheckIcon size={15} />
                          <span>Equipped</span>
                        </>
                      ) : inspectedItem.owned ? (
                        "Equip Now"
                      ) : itemShort > 0 ? (
                        `Need ${itemShort} coins`
                      ) : (
                        <>
                          <span>Buy ·</span>
                          <ArenaCoinIcon size={16} />
                          <span>{itemPrice}</span>
                        </>
                      )}
                    </button>
                    {inspectedItem.equipped && inspectedDest.href && inspectedDest.cta && (
                      <Link href={inspectedDest.href} className={styles.sheetLinkBtn}>
                        {inspectedDest.cta}
                      </Link>
                    )}
                  </>
                ) : inspectedHonour ? (
                  inspectedHonour.equippable ? (
                    <button
                      type="button"
                      className={`${styles.sheetPrimaryBtn} ${inspectedHonour.equipped ? styles.sheetPrimaryBtnEquipped : ""}`}
                      disabled={busy || !inspectedHonour.earned || inspectedHonour.equipped}
                      onClick={() => void act("equip", inspectedHonour.id)}
                    >
                      {inspectedHonour.equipped ? (
                        <>
                          <CheckIcon size={15} />
                          <span>Equipped</span>
                        </>
                      ) : inspectedHonour.earned ? (
                        "Equip 24K Gold"
                      ) : (
                        "Win to Unlock"
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={styles.sheetPrimaryBtn}
                      onClick={() => setInspectTarget(null)}
                    >
                      {inspectedHonour.earned ? "Active everywhere ✓" : "Close"}
                    </button>
                  )
                ) : (
                  <>
                    <Link href="/experience" className={styles.sheetPrimaryBtn}>
                      Open Profile →
                    </Link>
                    <button
                      type="button"
                      className={styles.sheetLinkBtn}
                      onClick={() => setInspectTarget(null)}
                    >
                      Close
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
          </div>,
          document.body,
        );
      })()}

      {/* Confirm Purchase Dialog */}
      {typeof document !== "undefined" && pendingPurchase && rewards && createPortal(
        <div className={styles.overlayRoot}>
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
                  <div className={styles.freezeBadge} style={{ width: 64, height: 64, borderRadius: 18 }}>
                    <FreezeShieldIcon size={32} />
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
                <span className={styles.dropPill}>Confirm Purchase</span>
                {pendingPurchase.kind === "cosmetic" &&
                  pendingPurchase.item.rarity &&
                  pendingPurchase.item.rarity !== "COMMON" && (
                    <span className={`${styles.artTagRarity} ${rarityTagClassName(pendingPurchase.item.rarity)}`} style={{ position: "static" }}>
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
        </div>,
        document.body,
      )}
    </AppShell>
  );
}
