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
  kindLabel,
  ledgerKindLabel,
  rarityLabel,
  type CosmeticKind,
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

type StoreFilter = "ALL" | CosmeticKind | "PRESTIGE";

const HONOUR_VAULT = [
  {
    id: "BALLON_WINNER",
    title: "Arena Golden Ball (#1)",
    rule: "Unlocks unbuyable 24K Arena Gold card + gold ring + 500 coins.",
    check: (p?: PlayerExperience["prestige"]) => (p?.ballonWins ?? 0) > 0,
  },
  {
    id: "BALLON_PODIUM",
    title: "Season Podium (Top 3)",
    rule: "Silver aura ring + 250 / 150 coin season reward.",
    check: (p?: PlayerExperience["prestige"]) => (p?.ballonPodiums ?? 0) > 0,
  },
  {
    id: "TOURNAMENT_CHAMPION",
    title: "Tournament Champion",
    rule: "Champion crown emblem + 200 Arena Coins.",
    check: (p?: PlayerExperience["prestige"]) => (p?.championships ?? 0) > 0,
  },
  {
    id: "GOLDEN_BOOT",
    title: "Golden Boot",
    rule: "Striker boot emblem + 150 Arena Coins.",
    check: (p?: PlayerExperience["prestige"]) => (p?.goldenBoots ?? 0) > 0,
  },
  {
    id: "GOLDEN_GLOVE",
    title: "Golden Glove",
    rule: "Defensive glove emblem + 150 Arena Coins.",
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
  const [previewTitle, setPreviewTitle] = useState<string | null>(null);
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

  async function act(kind: "purchase" | "equip" | "streak-freeze", itemId?: string) {
    if (pendingRef.current || !rewards) return;
    pendingRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const url =
        kind === "streak-freeze"
          ? "/experience/me/perks/streak-freeze"
          : `/experience/me/cosmetics/${kind}`;
      const body = kind === "streak-freeze" ? { intent: "STREAK_FREEZE" } : { itemId };
      const response = await authenticatedRequest<ApiData<DailyRewardsData>>(url, {
        method: kind === "equip" ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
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
        window.dispatchEvent(new Event("fc-arena:cosmetics-changed"));
      }
      const receipt = response.data.receipt;
      setNotice(
        kind === "streak-freeze"
          ? "Streak Freeze token added! Your next single missed day is protected."
          : kind === "purchase"
            ? receipt?.alreadyApplied
              ? "You already own this item."
              : "Unlocked! Tap Equip to wear it."
            : "Your style has been updated.",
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
  const activeBackground =
    previewBackground ?? rewards?.cosmetics.background ?? experience?.cosmetics?.background ?? "CLASSIC";
  const activeBadge =
    previewBadge ?? rewards?.cosmetics.badge ?? experience?.cosmetics?.badge ?? null;
  const activeTitle =
    previewTitle ?? rewards?.cosmetics.title ?? experience?.cosmetics?.title ?? null;
  const isPreviewing = previewBackground !== null || previewBadge !== null || previewTitle !== null;

  const weeklyDropItem = useMemo(() => {
    if (!rewards?.weeklyDrop) return null;
    return rewards.catalog.find((item) => item.id === rewards.weeklyDrop?.itemId) ?? null;
  }, [rewards]);

  const previewLabel = useMemo(() => {
    if (previewBackground === "PRESTIGE_GOLD") return "24K Arena Gold · Earned Only";
    const bgItem = previewBackground ? rewards?.catalog.find((i) => i.id === previewBackground) : null;
    const badgeItem = previewBadge ? rewards?.catalog.find((i) => i.id === previewBadge) : null;
    const titleItem = previewTitle ? rewards?.catalog.find((i) => i.id === previewTitle) : null;
    if (bgItem) return `${bgItem.name} · ${rarityLabel(bgItem.rarity)}`;
    if (badgeItem) return `${badgeItem.name} · ${rarityLabel(badgeItem.rarity)}`;
    if (titleItem) return `${titleItem.name} · ${rarityLabel(titleItem.rarity)}`;
    return "Your current equipped look";
  }, [previewBackground, previewBadge, previewTitle, rewards]);

  const filteredCatalog = useMemo(() => {
    const items = rewards?.catalog ?? [];
    if (filter === "PRESTIGE") return [];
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
  }

  return (
    <AppShell currentUser={user || undefined}>
      <div className={styles.page}>
        <FcPageHeader
          title="Arena Store"
          icon="sparkle"
          subtitle="Earn coins by playing verified matches, Fantasy & awards. Spend on utility perks and original styles."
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
            <div className={styles.walletStat}>
              <strong>{freezes}/{maxFreezes}</strong>
              <span>Streak Freezes</span>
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
          <div className={styles.skeletonLayout} role="status" aria-label="Loading Arena Store">
            <div className={`${styles.skeletonBlock} ${styles.skeletonPreview}`} />
            <div className={styles.skeletonGrid}>
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div key={idx} className={`${styles.skeletonBlock} ${styles.skeletonCard}`} />
              ))}
            </div>
          </div>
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
                        setPreviewTitle(null);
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
                <p className={styles.previewMeta}>
                  Earn coins automatically: <strong>+5</strong> match · <strong>+150/+100/+50</strong> Fantasy ·{" "}
                  <strong>+200</strong> Champion · <strong>+500</strong> Season #1.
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
              </div>

              <div className={`${styles.card} ${styles.utilityCard}`}>
                <span className={styles.previewEyebrow}>Utility Perk</span>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "var(--theme-text)" }}>
                  Streak Freeze Token ({freezes}/{maxFreezes})
                </h3>
                <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: "var(--theme-text-secondary)" }}>
                  Automatically saves your daily check-in streak if you miss one IST calendar day.
                </p>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={busy || freezes >= maxFreezes || rewards.balance < freezePrice}
                  onClick={() => void act("streak-freeze")}
                >
                  {freezes >= maxFreezes
                    ? "Max held (3/3)"
                    : rewards.balance < freezePrice
                      ? `Need ${freezePrice - rewards.balance} more coins`
                      : `Buy Freeze · ${freezePrice} coins`}
                </button>
              </div>
            </aside>

            <section className={styles.catalogColumn} aria-label="Store catalog">
              {rewards.weeklyDrop && weeklyDropItem && (
                <div className={styles.dropBanner}>
                  <div>
                    <span className={styles.previewEyebrow}>
                      {rewards.weeklyDrop.active ? "Weekend Drop Live · 20% Off" : "Next Weekend Drop (Fri 6 PM IST)"}
                    </span>
                    <h2 style={{ margin: "2px 0", fontSize: 18, fontWeight: 850, color: "var(--theme-text)" }}>
                      {weeklyDropItem.name}
                    </h2>
                    <p style={{ margin: 0, fontSize: 12, color: "var(--theme-text-secondary)" }}>
                      {rewards.weeklyDrop.active
                        ? `Drop price: ${weeklyDropItem.effectivePrice ?? weeklyDropItem.price} coins (was ${weeklyDropItem.price}). Ends Sunday 11:59 PM IST.`
                        : `Rotates automatically every Friday–Sunday with ${rewards.weeklyDrop.discountPercent}% off.`}
                    </p>
                  </div>
                  {rewards.weeklyDrop.active && !weeklyDropItem.owned && (
                    <button
                      type="button"
                      className={styles.primaryButton}
                      style={{ flex: "0 0 auto" }}
                      disabled={busy || rewards.balance < (weeklyDropItem.effectivePrice ?? weeklyDropItem.price)}
                      onClick={() => void act("purchase", weeklyDropItem.id)}
                    >
                      Unlock · {weeklyDropItem.effectivePrice ?? weeklyDropItem.price}
                    </button>
                  )}
                </div>
              )}

              <div className={styles.filterRow} role="group" aria-label="Filter store items">
                {(
                  [
                    ["ALL", `All (${rewards.catalog.length + prestigeCatalog.length})`],
                    ["BACKGROUND", "Themes"],
                    ["BADGE", "Badges"],
                    ["TITLE", "Titles"],
                    ["SHARE_THEME", "Story Styles"],
                    ["CHAT_FLAIR", "Chat Flair"],
                    ["PITCH_THEME", "Pitch"],
                    ["PRESTIGE", "Prestige"],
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
                    legend rings, coin bonuses, and emblems by winning verified competitions.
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
                    const price = item.effectivePrice ?? item.price;
                    const shortfall = Math.max(0, price - rewards.balance);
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
                      (item.kind === "BADGE" && previewBadge === item.id) ||
                      (item.kind === "TITLE" && previewTitle === item.id);
                    return (
                      <article
                        key={item.id}
                        data-rarity={rarity}
                        className={`${styles.card} ${isItemPreviewing ? styles.cardPreviewing : ""}`}
                      >
                        <div className={styles.cardTop}>
                          <div className={`daily-swatch cosmetic-${item.id}`} aria-hidden="true">
                            {cosmeticGlyph(item.id)}
                          </div>
                          <div className={styles.cardCopy}>
                            <div className={styles.rarityRow}>
                              <span className={`${styles.rarityBadge} ${rarityClass}`}>
                                {rarityLabel(rarity)}
                              </span>
                              <span className={styles.rarityBadge}>{kindLabel(item.kind)}</span>
                              {item.onWeeklyDrop && (
                                <span className={`${styles.rarityBadge} ${styles.rarityEARNED}`}>-20%</span>
                              )}
                            </div>
                            <h3>{item.name}</h3>
                            <p>{item.description}</p>
                          </div>
                        </div>
                        {!item.owned && shortfall > 0 && (
                          <p className={styles.shortHint}>Need {shortfall} more Arena Coins</p>
                        )}
                        <div className={styles.actions}>
                          {canPreview(item.kind) && (
                            <button
                              type="button"
                              className={styles.previewButton}
                              onClick={() => previewItem(item)}
                            >
                              Preview
                            </button>
                          )}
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
                                : `Unlock · ${price}`}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {rewards.ledger.length > 0 && (
                <details className="daily-ledger">
                  <summary>Recent coin activity</summary>
                  <ul>
                    {rewards.ledger.map((entry) => (
                      <li key={entry.id}>
                        <span>
                          {ledgerKindLabel(entry.kind)}
                          <small>
                            {new Date(entry.createdAt).toLocaleDateString("en-IN", {
                              timeZone: "Asia/Kolkata",
                              day: "numeric",
                              month: "short",
                            })}
                          </small>
                        </span>
                        <b>
                          {entry.delta > 0 ? "+" : ""}
                          {entry.delta} coins
                        </b>
                        <span>Balance: {entry.balanceAfter}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}
