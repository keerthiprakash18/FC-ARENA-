"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@/components/app/app-shell";
import { FcPageHeader } from "@/components/fc/fc-ui";
import { PlayerIdentityCard } from "@/components/experience/player-identity-card";
import {
  authenticatedRequest,
  getCurrentUser,
  type CurrentUser,
} from "@/lib/auth-client";
import {
  cosmeticGlyph,
  rarityLabel,
  type DailyRewardsData,
  type StoreCatalogItem,
} from "@/lib/daily-rewards";
import {
  errorMessage,
  type ApiData,
  type PlayerExperience,
} from "@/lib/player-experience";
import styles from "./store.module.css";

interface CareerSnapshot {
  lifetimeStatistics: {
    matches: number;
    wins: number;
    goalsFor: number;
    winRate: number;
  };
}

type StoreFilter = "ALL" | "BACKGROUND" | "BADGE" | "PRESTIGE";

const HONOUR_VAULT = [
  {
    id: "BALLON_WINNER",
    title: "Arena Golden Ball (#1)",
    rule: "Unlocks unbuyable 24K Arena Gold card + gold legend ring.",
    check: (p?: PlayerExperience["prestige"]) => (p?.ballonWins ?? 0) > 0,
  },
  {
    id: "BALLON_PODIUM",
    title: "Season Podium (Top 3)",
    rule: "Silver aura portrait ring on your Player Edition card.",
    check: (p?: PlayerExperience["prestige"]) => (p?.ballonPodiums ?? 0) > 0,
  },
  {
    id: "TOURNAMENT_CHAMPION",
    title: "Tournament Champion",
    rule: "Official Champion crown emblem on your card & profile.",
    check: (p?: PlayerExperience["prestige"]) => (p?.championships ?? 0) > 0,
  },
  {
    id: "GOLDEN_BOOT",
    title: "Golden Boot",
    rule: "Striker boot emblem earned by leading tournament goals.",
    check: (p?: PlayerExperience["prestige"]) => (p?.goldenBoots ?? 0) > 0,
  },
  {
    id: "GOLDEN_GLOVE",
    title: "Golden Glove",
    rule: "Goalkeeper glove emblem earned for best defensive record.",
    check: (p?: PlayerExperience["prestige"]) => (p?.goldenGloves ?? 0) > 0,
  },
] as const;

export default function ArenaStorePage() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [career, setCareer] = useState<CareerSnapshot | null>(null);
  const [experience, setExperience] = useState<PlayerExperience | null>(null);
  const [rewards, setRewards] = useState<DailyRewardsData | null>(null);
  const [filter, setFilter] = useState<StoreFilter>("ALL");
  const [previewBackground, setPreviewBackground] = useState<string | null>(null);
  const [previewBadge, setPreviewBadge] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pendingRef = useRef(false);

  const loadAll = useCallback(async () => {
    setError("");
    try {
      const [u, c, exp, rw] = await Promise.all([
        getCurrentUser(),
        authenticatedRequest<ApiData<CareerSnapshot>>("/players/me/career"),
        authenticatedRequest<ApiData<PlayerExperience>>("/experience/me"),
        authenticatedRequest<ApiData<DailyRewardsData>>("/experience/me/check-in"),
      ]);
      setUser(u);
      setCareer(c.data);
      setExperience(exp.data);
      setRewards(rw.data);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const refresh = () => {
      void loadAll();
    };
    window.addEventListener("fc-arena:rewards-changed", refresh);
    return () => window.removeEventListener("fc-arena:rewards-changed", refresh);
  }, [loadAll]);

  async function act(kind: "purchase" | "equip", itemId: string) {
    if (pendingRef.current || !rewards) return;
    pendingRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await authenticatedRequest<ApiData<DailyRewardsData>>(
        `/experience/me/cosmetics/${kind}`,
        {
          method: kind === "equip" ? "PATCH" : "POST",
          body: JSON.stringify({ itemId }),
        },
      );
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
        window.dispatchEvent(new Event("fc-arena:cosmetics-changed"));
      }
      const receipt = response.data.receipt;
      setNotice(
        kind === "purchase"
          ? receipt?.alreadyApplied
            ? "You already own this item."
            : "Unlocked! Tap Equip to wear it on your player card."
          : "Player card updated.",
      );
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
  const activeBackground = previewBackground ?? rewards?.cosmetics.background ?? experience?.cosmetics?.background ?? "CLASSIC";
  const activeBadge = previewBadge ?? rewards?.cosmetics.badge ?? experience?.cosmetics?.badge ?? null;
  const isPreviewing = previewBackground !== null || previewBadge !== null;

  const previewLabel = useMemo(() => {
    if (previewBackground === "PRESTIGE_GOLD") return "24K Arena Gold · Earned Only";
    const bgItem = previewBackground ? rewards?.catalog.find((i) => i.id === previewBackground) : null;
    const badgeItem = previewBadge ? rewards?.catalog.find((i) => i.id === previewBadge) : null;
    if (bgItem) return `${bgItem.name} · ${rarityLabel(bgItem.rarity)}`;
    if (badgeItem) return `${badgeItem.name} · ${rarityLabel(badgeItem.rarity)}`;
    return "Your current equipped look";
  }, [previewBackground, previewBadge, rewards]);

  const filteredCatalog = useMemo(() => {
    const items = rewards?.catalog ?? [];
    if (filter === "BACKGROUND") return items.filter((item) => item.kind === "BACKGROUND");
    if (filter === "BADGE") return items.filter((item) => item.kind === "BADGE");
    if (filter === "PRESTIGE") return [];
    return items;
  }, [filter, rewards]);

  const prestigeCatalog = rewards?.prestigeCatalog ?? [];

  function previewItem(item: Pick<StoreCatalogItem, "id" | "kind">) {
    if (item.kind === "BACKGROUND") setPreviewBackground(item.id);
    else setPreviewBadge(item.id);
  }

  return (
    <AppShell currentUser={user || undefined}>
      <div className={styles.page}>
        <FcPageHeader
          title="Arena Store"
          icon="sparkle"
          subtitle="Original player card themes & badges earned with Arena Coins. Competitive trophies can never be bought."
          action={
            <Link
              href="/experience#daily-check-in"
              className="theme-secondary-button inline-flex min-h-11 items-center border px-4 text-sm font-semibold"
            >
              Daily check-in
            </Link>
          }
        />

        <section className={styles.walletBar} aria-label="Arena Coins wallet">
          <div className={styles.walletMetrics}>
            <div className={styles.walletStat}>
              <span className={styles.walletCoin} aria-hidden="true">◉</span>
              <strong>{rewards ? rewards.balance.toLocaleString() : "—"}</strong>
              <span>Arena Coins</span>
            </div>
            <div className={styles.walletStat}>
              <strong>{rewards ? rewards.streak : "—"}</strong>
              <span>day streak</span>
            </div>
          </div>
          <Link href="/experience#daily-check-in" className={styles.earnLink}>
            {rewards?.claimedToday ? "View check-in calendar →" : "Collect today’s coins →"}
          </Link>
        </section>

        {error && (
          <div role="alert" className={`${styles.notice} ${styles.noticeError}`}>
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className={`${styles.notice} ${styles.noticeSuccess}`}>
            {notice}
          </div>
        )}

        {!user || !career || !rewards ? (
          <p role="status">Loading Arena Store…</p>
        ) : (
          <div className={styles.layout}>
            <aside className={styles.previewColumn} aria-label="Live player card preview">
              <div className={styles.previewPanel}>
                <div className={styles.previewHeader}>
                  <div>
                    <span className={styles.previewEyebrow}>Live Preview</span>
                    <p className={styles.previewTitle}>{previewLabel}</p>
                  </div>
                  {isPreviewing && (
                    <button
                      type="button"
                      className={styles.resetPreview}
                      onClick={() => {
                        setPreviewBackground(null);
                        setPreviewBadge(null);
                      }}
                    >
                      Reset
                    </button>
                  )}
                </div>
                <div className={styles.previewFrame}>
                  <PlayerIdentityCard
                    player={{
                      name: user.player?.identity?.inGameName || user.fullName,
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
                            cosmetics: { background: activeBackground, badge: activeBadge },
                            prestige,
                          }
                        : null
                    }
                  />
                </div>
                <p className={styles.previewMeta}>
                  Tap <strong>Preview</strong> on any item to try it on your card before unlocking.
                </p>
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
                </div>
              </div>
            </aside>

            <section className={styles.catalogColumn} aria-label="Store catalog">
              <div className={styles.filterRow} role="group" aria-label="Filter store items">
                {(
                  [
                    ["ALL", `All (${rewards.catalog.length + prestigeCatalog.length})`],
                    ["BACKGROUND", `Themes (${rewards.catalog.filter((i) => i.kind === "BACKGROUND").length})`],
                    ["BADGE", `Badges (${rewards.catalog.filter((i) => i.kind === "BADGE").length})`],
                    ["PRESTIGE", "Earned Prestige"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={styles.filterPill}
                    aria-pressed={filter === value}
                    onClick={() => setFilter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {(filter === "ALL" || filter === "PRESTIGE") && (
                <div className={styles.prestigeSection}>
                  <div>
                    <span className={styles.previewEyebrow}>Never For Sale</span>
                    <h2>Trophy Prestige Vault</h2>
                  </div>
                  <p>
                    Competitive honours belong purely to winners. Earn <strong>24K Arena Gold</strong>,
                    legend rings, and card emblems by winning verified FC ARENA competitions.
                  </p>
                  {prestigeCatalog.map((item) => (
                    <article
                      key={item.id}
                      className={`${styles.card} ${styles.cardPrestige} ${previewBackground === item.id ? styles.cardPreviewing : ""}`}
                    >
                      <div className={styles.cardTop}>
                        <div className={`daily-swatch cosmetic-${item.id}`} aria-hidden="true">
                          {cosmeticGlyph(item.id)}
                        </div>
                        <div className={styles.cardCopy}>
                          <div className={styles.rarityRow}>
                            <span className={`${styles.rarityBadge} ${styles.rarityEARNED}`}>Earned Only</span>
                          </div>
                          <h3>{item.name}</h3>
                          <p>{item.requirement}</p>
                        </div>
                      </div>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={styles.previewButton}
                          onClick={() => setPreviewBackground(item.id)}
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          className={styles.primaryButton}
                          disabled={busy || !item.earned || item.equipped}
                          onClick={() => void act("equip", item.id)}
                        >
                          {item.equipped ? "Equipped ✓" : item.earned ? "Equip Legend Gold" : "Win to unlock"}
                        </button>
                      </div>
                    </article>
                  ))}
                  <div className={styles.prestigeGrid}>
                    {HONOUR_VAULT.map((honour) => {
                      const earned = honour.check(prestige);
                      return (
                        <div
                          key={honour.id}
                          className={`${styles.prestigeRow} ${earned ? styles.prestigeRowEarned : ""}`}
                        >
                          <strong>{earned ? "✓ " : "○ "}{honour.title}</strong>
                          <span>{honour.rule}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {filteredCatalog.length > 0 && (
                <div className={styles.grid}>
                  {filteredCatalog.map((item) => {
                    const shortfall = Math.max(0, item.price - rewards.balance);
                    const rarity = item.rarity ?? "COMMON";
                    const rarityClass =
                      rarity === "LEGENDARY"
                        ? styles.rarityLEGENDARY
                        : rarity === "EPIC"
                          ? styles.rarityEPIC
                          : rarity === "RARE"
                            ? styles.rarityRARE
                            : "";
                    const isItemPreviewing =
                      (item.kind === "BACKGROUND" && previewBackground === item.id) ||
                      (item.kind === "BADGE" && previewBadge === item.id);
                    return (
                      <article
                        key={item.id}
                        className={`${styles.card} ${isItemPreviewing ? styles.cardPreviewing : ""}`}
                      >
                        <div className={styles.cardTop}>
                          <div className={`daily-swatch cosmetic-${item.id}`} aria-hidden="true">
                            {item.kind === "BADGE" ? cosmeticGlyph(item.id) : "FC"}
                          </div>
                          <div className={styles.cardCopy}>
                            <div className={styles.rarityRow}>
                              <span className={`${styles.rarityBadge} ${rarityClass}`}>
                                {rarityLabel(rarity)}
                              </span>
                              <span className={styles.rarityBadge}>
                                {item.kind === "BADGE" ? "Badge" : "Theme"}
                              </span>
                            </div>
                            <h3>{item.name}</h3>
                            <p>{item.description}</p>
                          </div>
                        </div>
                        {!item.owned && shortfall > 0 && (
                          <p className={styles.shortHint}>Need {shortfall} more Arena Coins</p>
                        )}
                        <div className={styles.actions}>
                          <button
                            type="button"
                            className={styles.previewButton}
                            onClick={() => previewItem(item)}
                          >
                            Preview
                          </button>
                          <button
                            type="button"
                            className={styles.primaryButton}
                            disabled={busy || item.equipped || (!item.owned && shortfall > 0)}
                            onClick={() => void act(item.owned ? "equip" : "purchase", item.id)}
                          >
                            {item.equipped
                              ? "Equipped ✓"
                              : item.owned
                                ? "Equip"
                                : `Unlock · ${item.price}`}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}
