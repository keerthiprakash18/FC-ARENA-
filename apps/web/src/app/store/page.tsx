"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { AppShell } from "@/components/app/app-shell";
import { FcPageHeader } from "@/components/fc/fc-ui";
import { PlayerIdentityCard } from "@/components/experience/player-identity-card";
import {
  authenticatedRequest,
  getCurrentUser,
  invalidateSwrCachePrefix,
  type CurrentUser,
} from "@/lib/auth-client";
import {
  cosmeticAccent,
  cosmeticGlyph,
  cosmeticPalette,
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

const HONOUR_VAULT = [
  {
    id: "BALLON_WINNER",
    title: "Arena Golden Ball (#1)",
    rule: "24K Arena Gold card + gold ring + 500 coins.",
    check: (p?: PlayerExperience["prestige"]) => (p?.ballonWins ?? 0) > 0,
  },
  {
    id: "BALLON_PODIUM",
    title: "Season Podium (Top 3)",
    rule: "Silver aura ring + 250 / 150 coin bonus.",
    check: (p?: PlayerExperience["prestige"]) => (p?.ballonPodiums ?? 0) > 0,
  },
  {
    id: "TOURNAMENT_CHAMPION",
    title: "Tournament Champion",
    rule: "Champion crown emblem + 200 coins.",
    check: (p?: PlayerExperience["prestige"]) => (p?.championships ?? 0) > 0,
  },
  {
    id: "GOLDEN_BOOT",
    title: "Golden Boot",
    rule: "Striker boot emblem + 150 coins.",
    check: (p?: PlayerExperience["prestige"]) => (p?.goldenBoots ?? 0) > 0,
  },
  {
    id: "GOLDEN_GLOVE",
    title: "Golden Glove",
    rule: "Defensive glove emblem + 150 coins.",
    check: (p?: PlayerExperience["prestige"]) => (p?.goldenGloves ?? 0) > 0,
  },
] as const;

function perkDestination(
  kind: CosmeticKind | "FREEZE",
  fantasyEnabled = false,
): { label: string; short: string; href?: string; cta?: string } {
  switch (kind) {
    case "BACKGROUND":
    case "BADGE":
    case "TITLE":
      return {
        label: "Profile & Public Player Card",
        short: "Profile Card",
        href: "/experience",
        cta: "View on Card →",
      };
    case "SHARE_THEME":
      return {
        label: "Player & Match Share Cards",
        short: "Share Cards",
        href: "/experience",
        cta: "Open Share →",
      };
    case "CHAT_FLAIR":
      return {
        label: "Arena Talk Posts & Replies",
        short: "Arena Talk",
        href: "/arena-talk",
        cta: "See in Talk →",
      };
    case "PITCH_THEME":
      return fantasyEnabled
        ? {
            label: "Fantasy Squad Pitch",
            short: "Fantasy Pitch",
            href: "/fantasy",
            cta: "Open Pitch →",
          }
        : {
            label: "Fantasy Squad Pitch (when available)",
            short: "Fantasy Pitch",
          };
    case "FREEZE":
      return {
        label: "Daily Check-in Streak Shield",
        short: "Check-in Streak",
        href: "/experience#daily-check-in",
        cta: "View Streak →",
      };
  }
}

function rarityClassName(rarity?: CosmeticRarity) {
  if (rarity === "LEGENDARY") return styles.rarityLEGENDARY;
  if (rarity === "EPIC") return styles.rarityEPIC;
  if (rarity === "RARE") return styles.rarityRARE;
  return styles.rarityCOMMON;
}

const ItemVisualStage = memo(function ItemVisualStage({
  id,
  name,
  kind,
  palette,
  accent,
  playerName,
}: {
  id: string;
  name: string;
  kind: CosmeticKind;
  palette?: readonly [string, string];
  accent?: string | null;
  playerName: string;
}) {
  const [c1, c2] = palette ?? cosmeticPalette(id);
  const edge = accent ?? cosmeticAccent(id) ?? "#e5c168";
  const shortName = playerName.slice(0, 12);

  if (kind === "BACKGROUND") {
    return (
      <div
        className={styles.stage}
        style={{ background: `radial-gradient(circle at 80% 18%, ${edge}40, transparent 52%), linear-gradient(145deg, ${c1}, ${c2})` }}
        aria-hidden="true"
      >
        <div className={styles.miniCard} style={{ borderColor: `${edge}aa`, background: `linear-gradient(155deg, ${c1}, #090e17)` }}>
          <span className={styles.miniCardOvr} style={{ color: edge }}>99</span>
          <span className={styles.miniCardGlyph} style={{ color: edge }}>{cosmeticGlyph(id)}</span>
          <span className={styles.miniCardName}>{shortName}</span>
        </div>
      </div>
    );
  }

  if (kind === "SHARE_THEME") {
    return (
      <div
        className={styles.stage}
        style={{ background: `linear-gradient(155deg, ${c1}, ${c2})` }}
        aria-hidden="true"
      >
        <div className={styles.miniStory} style={{ borderColor: `${edge}aa`, background: `linear-gradient(180deg, ${c1}, #070b12)` }}>
          <span className={styles.miniStoryBrand} style={{ color: edge }}>FC ARENA</span>
          <span className={styles.miniStoryScore}>3 — 1</span>
          <span className={styles.miniStoryBar} style={{ background: edge }} />
        </div>
      </div>
    );
  }

  if (kind === "CHAT_FLAIR") {
    const flairColor =
      id === "FLAIR_GOLD_RING" ? "#facc15" : id === "FLAIR_EMERALD_SPARK" ? "#34d399" : "#38bdf8";
    return (
      <div
        className={styles.stage}
        style={{ background: `radial-gradient(circle at 50% 50%, ${flairColor}30, transparent 60%), linear-gradient(145deg, #0d1526, #070b12)` }}
        aria-hidden="true"
      >
        <div className={styles.miniFlair} style={{ borderColor: flairColor, boxShadow: `0 0 18px ${flairColor}44` }}>
          <span className={styles.miniFlairDot} style={{ background: flairColor }} />
          <span>{shortName}</span>
          <span className={styles.miniFlairTag} style={{ color: flairColor }}>{name.split(" ")[0]}</span>
        </div>
      </div>
    );
  }

  if (kind === "PITCH_THEME") {
    const pitchBg =
      id === "PITCH_GOLD_ARENA"
        ? "linear-gradient(180deg, #3b2c0c 0%, #1c1607 100%)"
        : id === "PITCH_NIGHT_VELVET"
          ? "linear-gradient(180deg, #10253a 0%, #09131f 100%)"
          : "linear-gradient(180deg, #0e4730 0%, #08291c 100%)";
    const lineColor = id === "PITCH_GOLD_ARENA" ? "#f6ce7a" : id === "PITCH_NIGHT_VELVET" ? "#7dd3fc" : "#86efac";
    return (
      <div className={styles.stage} style={{ background: pitchBg }} aria-hidden="true">
        <div className={styles.miniPitch} style={{ borderColor: `${lineColor}aa` }}>
          <span className={styles.miniPitchMid} style={{ background: `${lineColor}99` }} />
          <span className={styles.miniPitchCircle} style={{ borderColor: `${lineColor}aa` }} />
          <span className={styles.miniPitchDot} style={{ background: lineColor }} />
        </div>
      </div>
    );
  }

  if (kind === "TITLE") {
    return (
      <div
        className={styles.stage}
        style={{ background: `radial-gradient(circle at 50% 40%, ${edge}28, transparent 60%), linear-gradient(145deg, #121a2a, #090d16)` }}
        aria-hidden="true"
      >
        <div className={styles.miniTitleRibbon} style={{ borderColor: `${edge}cc`, color: edge }}>
          <span>{cosmeticGlyph(id)}</span>
          <strong>{name}</strong>
        </div>
      </div>
    );
  }

  return (
    <div
      className={styles.stage}
      style={{ background: `radial-gradient(circle at 50% 45%, ${edge}35, transparent 62%), linear-gradient(145deg, #131c2e, #080d16)` }}
      aria-hidden="true"
    >
      <div className={styles.miniBadgeOrb} style={{ borderColor: `${edge}cc`, color: edge }}>
        {cosmeticGlyph(id)}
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
  const [previewOpen, setPreviewOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ text: string; href?: string; cta?: string } | null>(null);
  const [pendingPurchase, setPendingPurchase] = useState<PendingPurchase | null>(null);
  const pendingRef = useRef(false);

  useEffect(() => {
    if (!pendingPurchase) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pendingRef.current) setPendingPurchase(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingPurchase]);

  const loadAll = useCallback(async (signal?: AbortSignal) => {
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
  }, [router]);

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
        if (targetItem && canPreview(targetItem.kind)) setPreviewOpen(true);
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
  const isPreviewing = previewBackground !== null || previewBadge !== null || previewTitle !== null;
  const playerName = user?.player?.identity?.inGameName || user?.fullName || "Player";

  const spotlightItem = useMemo(() => {
    if (!rewards?.catalog.length) return null;
    if (rewards.weeklyDrop) {
      const found = rewards.catalog.find((item) => item.id === rewards.weeklyDrop?.itemId);
      if (found) return found;
    }
    return rewards.catalog.find((item) => item.rarity === "LEGENDARY") ?? rewards.catalog[0];
  }, [rewards]);

  const previewLabel = useMemo(() => {
    if (previewBackground === "PRESTIGE_GOLD") return "24K Arena Gold · Earned Only";
    const bgItem = previewBackground ? rewards?.catalog.find((i) => i.id === previewBackground) : null;
    const badgeItem = previewBadge ? rewards?.catalog.find((i) => i.id === previewBadge) : null;
    const titleItem = previewTitle ? rewards?.catalog.find((i) => i.id === previewTitle) : null;
    if (bgItem) return `${bgItem.name} · ${rarityLabel(bgItem.rarity)}`;
    if (badgeItem) return `${badgeItem.name} · ${rarityLabel(badgeItem.rarity)}`;
    if (titleItem) return `${titleItem.name} · ${rarityLabel(titleItem.rarity)}`;
    return "Your equipped card look";
  }, [previewBackground, previewBadge, previewTitle, rewards]);

  const filteredCatalog = useMemo(() => {
    const items = rewards?.catalog ?? [];
    if (filter === "PRESTIGE" || filter === "FREEZE") return [];
    if (filter === "ALL") return items;
    return items.filter((item) => item.kind === filter);
  }, [filter, rewards]);

  const prestigeCatalog = rewards?.prestigeCatalog ?? [];
  const freezes = rewards?.streakFreezes ?? 0;
  const maxFreezes = rewards?.maxStreakFreezes ?? 3;
  const freezePrice = rewards?.streakFreezePrice ?? 100;

  function canPreview(kind: CosmeticKind) {
    return kind === "BACKGROUND" || kind === "BADGE" || kind === "TITLE";
  }

  function previewItem(item: Pick<StoreCatalogItem, "id" | "kind">) {
    if (item.kind === "BACKGROUND") setPreviewBackground(item.id);
    else if (item.kind === "BADGE") setPreviewBadge(item.id);
    else if (item.kind === "TITLE") setPreviewTitle(item.id);
    setPreviewOpen(true);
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
          subtitle="Unlock card foils, story posters, badges, titles, chat flair, pitch themes & Streak Freeze."
          action={
            <div className={styles.headerBtns}>
              <button
                type="button"
                className="theme-secondary-button inline-flex min-h-11 items-center border px-3 text-sm font-semibold"
                onClick={() => setPreviewOpen((v) => !v)}
              >
                {previewOpen ? "Hide Card" : "My Card"}
              </button>
              <Link
                href="/experience#daily-check-in"
                className="theme-secondary-button inline-flex min-h-11 items-center border px-3 text-sm font-semibold"
              >
                Check-in
              </Link>
            </div>
          }
        />

        {/* Game-style dark obsidian Coin HUD */}
        <section className={styles.hudBar} aria-label="Arena Coins wallet">
          <div className={styles.hudStats}>
            <div className={styles.hudCoinChip}>
              <span className={styles.hudCoinGlyph} aria-hidden="true">◉</span>
              <strong>{rewards ? rewards.balance.toLocaleString() : "—"}</strong>
              <small>Coins</small>
            </div>
            <div className={styles.hudPill}>
              <strong>{rewards ? `${rewards.streak}d` : "—"}</strong>
              <small>Streak</small>
            </div>
            <div className={styles.hudPill}>
              <strong>{freezes}/{maxFreezes}</strong>
              <small>Freeze</small>
            </div>
          </div>
          <Link href="/experience#daily-check-in" className={styles.earnBtn}>
            {rewards?.claimedToday ? "Earn More +" : "Claim Daily +"}
          </Link>
        </section>

        {error && (
          <div role="alert" className={`${styles.notice} ${styles.noticeError} ${styles.noticeRow}`}>
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadAll()}
              className="theme-secondary-button inline-flex min-h-9 shrink-0 items-center rounded-lg border px-3 text-xs font-bold"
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

        {/* Where your claimed perks actually appear */}
        <div className={styles.perkMap} aria-label="Where equipped Store items appear">
          <span className={styles.perkMapLabel}>See equipped items:</span>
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
            {/* Collapsible Live Card Preview Panel (keeps Store packs above the fold on mobile!) */}
            {previewOpen && (
              <section className={styles.previewDrawer} aria-label="Live player card preview">
                <div className={styles.previewDrawerHead}>
                  <div>
                    <span className={styles.eyebrowGold}>Live Card Preview</span>
                    <p className={styles.previewTitle}>{previewLabel}</p>
                  </div>
                  <div className={styles.previewDrawerActions}>
                    {isPreviewing && (
                      <button
                        type="button"
                        className={styles.miniGhostBtn}
                        onClick={() => {
                          setPreviewBackground(null);
                          setPreviewBadge(null);
                          setPreviewTitle(null);
                        }}
                      >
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

            {/* Hero Featured Offer Banner (EA FC Mobile Store vibe) */}
            {spotlightItem && (
              <section className={styles.heroOffer} aria-label="Featured Store Offer">
                <div className={styles.heroOfferCopy}>
                  <div className={styles.heroBadges}>
                    <span className={styles.dropTag}>
                      {rewards.weeklyDrop?.active ? "WEEKEND DROP · -20%" : "FEATURED OFFER"}
                    </span>
                    <span className={`${styles.rarityChip} ${rarityClassName(spotlightItem.rarity)}`}>
                      {rarityLabel(spotlightItem.rarity)}
                    </span>
                  </div>
                  <h2 className={styles.heroOfferTitle}>{spotlightItem.name}</h2>
                  <p className={styles.heroOfferSub}>{spotlightItem.description}</p>
                  <div className={styles.heroOfferActions}>
                    <button
                      type="button"
                      className={styles.goldCta}
                      disabled={
                        busy ||
                        spotlightItem.equipped ||
                        (!spotlightItem.owned && rewards.balance < (spotlightItem.effectivePrice ?? spotlightItem.price))
                      }
                      onClick={() =>
                        spotlightItem.owned
                          ? void act("equip", spotlightItem.id)
                          : requestCosmeticPurchase(spotlightItem)
                      }
                    >
                      {spotlightItem.equipped
                        ? "Equipped ✓"
                        : spotlightItem.owned
                          ? "Equip Now"
                          : `Unlock · ◉ ${spotlightItem.effectivePrice ?? spotlightItem.price}`}
                    </button>
                    {canPreview(spotlightItem.kind) && (
                      <button
                        type="button"
                        className={styles.ghostDarkBtn}
                        onClick={() => previewItem(spotlightItem)}
                      >
                        Preview
                      </button>
                    )}
                  </div>
                  {rewards.weeklyDrop?.active &&
                    spotlightItem.effectivePrice !== undefined &&
                    spotlightItem.effectivePrice < spotlightItem.price && (
                      <span className={styles.strikeMeta}>
                        Was <s>{spotlightItem.price}</s> · Ends Sunday 11:59 PM IST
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
                  />
                </div>
              </section>
            )}

            {/* Single-row horizontal swipeable shelf rail */}
            <nav className={styles.shelfRail} aria-label="Store categories">
              {(
                [
                  ["ALL", "All Packs"],
                  ["BACKGROUND", "Themes"],
                  ["SHARE_THEME", "Story"],
                  ["BADGE", "Badges"],
                  ["TITLE", "Titles"],
                  ["CHAT_FLAIR", "Flair"],
                  ["PITCH_THEME", "Pitch"],
                  ["FREEZE", "Boosts"],
                  ["PRESTIGE", "Vault"],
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

            {/* Buyable Collectible Packs Grid */}
            {(filter === "ALL" || filter === "FREEZE" || filteredCatalog.length > 0) && (
              <div className={styles.packGrid}>
                {(filter === "ALL" || filter === "FREEZE") && (
                  <article className={`${styles.packCard} ${styles.packFrost}`}>
                    <div className={styles.stage} style={{ background: "radial-gradient(circle at 50% 42%, rgba(56,189,248,0.34), transparent 62%), linear-gradient(155deg, #0b2545, #07131f)" }} aria-hidden="true">
                      <div className={styles.freezeOrb}>❄</div>
                    </div>
                    <div className={styles.packBody}>
                      <div className={styles.packMetaRow}>
                        <span className={`${styles.rarityChip} ${styles.rarityRARE}`}>Boost</span>
                        <span className={styles.kindTag}>Held {freezes}/{maxFreezes}</span>
                      </div>
                      <h3 className={styles.packTitle}>Streak Freeze</h3>
                      <p className={styles.packDesc}>Auto-saves your daily check-in streak if you miss 1 day.</p>
                      <span className={styles.wherePill}>Shown on: Check-in Streak</span>
                      <div className={styles.packActions}>
                        <button
                          type="button"
                          className={styles.packBuyBtn}
                          disabled={busy || freezes >= maxFreezes || rewards.balance < freezePrice}
                          onClick={requestFreezePurchase}
                        >
                          {freezes >= maxFreezes
                            ? `Max (${maxFreezes}/${maxFreezes})`
                            : rewards.balance < freezePrice
                              ? `Need ${freezePrice - rewards.balance}`
                              : `◉ ${freezePrice}`}
                        </button>
                      </div>
                    </div>
                  </article>
                )}

                {filteredCatalog.map((item) => {
                  const price = item.effectivePrice ?? item.price;
                  const shortfall = Math.max(0, price - rewards.balance);
                  const rarity = item.rarity ?? "COMMON";
                  const isItemPreviewing =
                    (item.kind === "BACKGROUND" && previewBackground === item.id) ||
                    (item.kind === "BADGE" && previewBadge === item.id) ||
                    (item.kind === "TITLE" && previewTitle === item.id);
                  return (
                    <article
                      key={item.id}
                      data-rarity={rarity}
                      className={`${styles.packCard} ${styles[`pack_${rarity}`]} ${isItemPreviewing ? styles.packActive : ""}`}
                    >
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
                          <span className={styles.kindTag}>
                            {item.onWeeklyDrop ? "-20%" : kindLabel(item.kind)}
                          </span>
                        </div>
                        <h3 className={styles.packTitle}>{item.name}</h3>
                        <p className={styles.packDesc}>{item.description}</p>
                        <span className={styles.wherePill}>Shown on: {perkDestination(item.kind, fantasyEnabled).short}</span>
                        <div className={styles.packActions}>
                          {canPreview(item.kind) && (
                            <button
                              type="button"
                              className={styles.packPreviewBtn}
                              onClick={() => previewItem(item)}
                              aria-label={`Preview ${item.name}`}
                            >
                              View
                            </button>
                          )}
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
                            {item.equipped
                              ? "Equipped ✓"
                              : item.owned
                                ? "Equip"
                                : shortfall > 0
                                  ? `Need ${shortfall}`
                                  : `◉ ${price}`}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Trophy Prestige Vault (Earned Only) */}
            {(filter === "ALL" || filter === "PRESTIGE") && (
              <section className={styles.vaultSection} aria-label="Trophy Prestige Vault">
                <div className={styles.vaultHead}>
                  <span className={styles.dropTag}>NEVER FOR SALE · WIN TO UNLOCK</span>
                  <h2 className={styles.vaultTitle}>Trophy Prestige Vault</h2>
                  <p className={styles.vaultSub}>
                    Earn 24K Arena Gold &amp; season coin bonuses by winning verified leagues, cups &amp; awards.
                  </p>
                </div>
                {prestigeCatalog.map((item) => (
                  <article key={item.id} className={styles.vaultCard}>
                    <div className={styles.vaultMiniVisual}>
                      <ItemVisualStage
                        id={item.id}
                        name={item.name}
                        kind={item.kind}
                        palette={item.palette}
                        accent={item.accent}
                        playerName={playerName}
                      />
                    </div>
                    <div className={styles.vaultCardBody}>
                      <h3 className={styles.packTitle}>{item.name}</h3>
                      <p className={styles.packDesc}>{item.requirement}</p>
                      <div className={styles.heroOfferActions}>
                        <button
                          type="button"
                          className={styles.goldCta}
                          disabled={busy || !item.earned || item.equipped}
                          onClick={() => void act("equip", item.id)}
                        >
                          {item.equipped ? "Equipped ✓" : item.earned ? "Equip 24K Gold" : "Win to Unlock"}
                        </button>
                        <button
                          type="button"
                          className={styles.ghostDarkBtn}
                          onClick={() => {
                            setPreviewBackground(item.id);
                            setPreviewOpen(true);
                          }}
                        >
                          Preview
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
                <div className={styles.honourGrid}>
                  {HONOUR_VAULT.map((honour) => {
                    const earned = honour.check(prestige);
                    return (
                      <div
                        key={honour.id}
                        className={`${styles.honourChip} ${earned ? styles.honourEarned : ""}`}
                      >
                        <strong>{earned ? "✓ " : "○ "}{honour.title}</strong>
                        <span>{honour.rule}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {rewards.ledger.length > 0 && (
              <details className={`daily-ledger overflow-hidden rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] shadow-sm`}>
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-bold text-[var(--theme-text)] hover:bg-[var(--theme-primary-soft)]">
                  <span>Recent coin activity</span>
                  <span className="rounded-full border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--theme-text-secondary)]">
                    {rewards.ledger.length} entries
                  </span>
                </summary>
                <ul className="divide-y divide-[var(--theme-border)] border-t border-[var(--theme-border)]">
                  {rewards.ledger.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-[var(--theme-text)]">
                          {ledgerKindLabel(entry.kind)}
                        </span>
                        <small className="block text-xs text-[var(--theme-text-muted)]">
                          {new Date(entry.createdAt).toLocaleDateString("en-IN", {
                            timeZone: "Asia/Kolkata",
                            day: "numeric",
                            month: "short",
                          })}
                        </small>
                      </span>
                      <b
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                          entry.delta > 0
                            ? "bg-[var(--theme-success-soft)] text-[var(--theme-success)]"
                            : "bg-[var(--theme-danger-soft)] text-[var(--theme-danger)]"
                        }`}
                      >
                        {entry.delta > 0 ? "+" : ""}
                        {entry.delta} coins
                      </b>
                      <span className="text-xs font-semibold tabular-nums text-[var(--theme-text-secondary)]">
                        Balance: {entry.balanceAfter}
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
                      "radial-gradient(circle at 50% 42%, rgba(56,189,248,0.34), transparent 62%), linear-gradient(155deg, #0b2545, #07131f)",
                  }}
                  aria-hidden="true"
                >
                  <div className={styles.freezeOrb}>❄</div>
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
                  : `Shown on: ${perkDestination(pendingPurchase.item.kind, fantasyEnabled).label}`}
              </p>
              <dl className={styles.confirmBreakdown}>
                <div>
                  <dt>Current balance</dt>
                  <dd>◉ {rewards.balance.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>Cost</dt>
                  <dd className={styles.confirmCost}>-◉ {pendingPurchase.price.toLocaleString()}</dd>
                </div>
                <div className={styles.confirmTotalRow}>
                  <dt>After purchase</dt>
                  <dd>◉ {Math.max(0, rewards.balance - pendingPurchase.price).toLocaleString()}</dd>
                </div>
              </dl>
              <div className={styles.confirmActions}>
                <button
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
                  {busy ? "Buying..." : `Confirm · ◉ ${pendingPurchase.price}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
