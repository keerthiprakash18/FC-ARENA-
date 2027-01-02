"use client";
import { useEffect, useState } from "react";
import { authenticatedRequest } from "@/lib/auth-client";
import { cosmeticBadge, cosmeticTitle } from "@/lib/daily-rewards";
import {
  PrestigeEmblem,
  StoreBadgeEmblem,
  graphemeInitials,
} from "./prestige-kit";
import kitStyles from "./prestige-kit.module.css";
import type {
  ApiData,
  PlayerCardData,
  PlayerExperience,
  PlayerPrestige,
} from "@/lib/player-experience";

type CardProgress = Pick<
  PlayerExperience,
  "frame" | "level" | "title" | "totalXp"
> & {
  streak?: number;
  cosmetics?: PlayerExperience["cosmetics"];
  prestige?: PlayerPrestige;
};

export function PlayerIdentityCard({
  player,
  progress,
}: {
  player: PlayerCardData;
  progress: CardProgress | null;
}) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  useEffect(() => {
    setAvatarFailed(false);
  }, [player.avatar]);

  const prestigeTier = progress?.prestige?.tier ?? "NONE";
  const prestigeBadges = progress?.prestige?.badges ?? [];
  const backgroundId = progress?.cosmetics?.background || "CLASSIC";
  const badgeId = progress?.cosmetics?.badge;
  const badgeText = cosmeticBadge(badgeId);
  const customTitleText = cosmeticTitle(progress?.cosmetics?.title);

  return (
    <div
      className={`player-edition frame-${progress?.frame || "CLASSIC"} prestige-${prestigeTier}`}
      data-background={backgroundId}
      data-prestige-tier={prestigeTier}
    >
      <div className="edition-top">
        <span>FC ARENA</span>
        <span>
          {backgroundId === "PRESTIGE_GOLD" ? "24K LEGEND EDITION" : "PLAYER EDITION"}
        </span>
      </div>
      <svg className="edition-pitch" viewBox="0 0 300 350" aria-hidden="true">
        <rect x="15" y="15" width="270" height="320" rx="4" />
        <path d="M15 175h270M85 15v55h130V15M85 335v-55h130v55" />
        <circle cx="150" cy="175" r="50" />
      </svg>
      <svg
        className={kitStyles.cardFiligree}
        viewBox="0 0 300 420"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d="M12 38V18a6 6 0 016-6h20M262 12h20a6 6 0 016 6v20M288 382v20a6 6 0 01-6 6h-20M38 408H18a6 6 0 01-6-6v-20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M18 28l10-10M272 18l10 10M282 392l-10 10M28 402l-10-10"
          fill="none"
          stroke="currentColor"
          strokeWidth="0.8"
          strokeOpacity="0.65"
        />
      </svg>
      <div className="edition-portrait">
        {player.avatar && !avatarFailed ? (
          <img
            src={player.avatar}
            alt=""
            onError={() => setAvatarFailed(true)}
          />
        ) : (
          <span>{graphemeInitials(player.name)}</span>
        )}
        <b className="edition-level">
          {progress ? progress.level : "—"}
          <small>LEVEL</small>
        </b>
      </div>
      <p className="edition-title">
        {customTitleText || progress?.title || "FC ARENA Player"}
      </p>
      {badgeText && badgeId && (
        <span className={`edition-cosmetic ${kitStyles.badgePillInline}`}>
          <StoreBadgeEmblem id={badgeId} size={14} />
          <span>{badgeText}</span>
        </span>
      )}
      {prestigeBadges.length > 0 && (
        <div className="edition-prestige-row" aria-label="Earned competitive honours">
          {prestigeBadges.slice(0, 3).map((item) => (
            <span
              key={item.id}
              title={item.label}
              className={`edition-prestige-chip tone-${item.tone}`}
            >
              <PrestigeEmblem id={item.id} size={13} />
              {item.shortLabel}
            </span>
          ))}
        </div>
      )}
      <h3>{player.name}</h3>
      <p className="edition-code">
        {player.code || "FC ARENA Player"}
        {player.verified && <span> · Verified identity ✓</span>}
      </p>
      <div className="edition-stats">
        {[
          ["Matches", player.matches],
          ["Wins", player.wins],
          ["Goals", player.goals],
        ].map(([label, value]) => (
          <div key={label}>
            <strong>{value}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <div className="edition-footer">
        <strong>
          {progress
            ? `${progress.totalXp.toLocaleString()} XP`
            : "Verified participation"}
        </strong>
        <span>
          {progress?.streak !== undefined
            ? `${progress.streak} week activity streak`
            : "Your football journey"}
        </span>
      </div>
    </div>
  );
}

export function PublicPlayerCard({
  userId,
  player,
}: {
  userId: string;
  player: PlayerCardData;
}) {
  const [progress, setProgress] = useState<{
    userId: string;
    value: CardProgress;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const load = () =>
      authenticatedRequest<ApiData<CardProgress>>(
        `/experience/players/${encodeURIComponent(userId)}`,
      )
        .then((response) => {
          if (active) setProgress({ userId, value: response.data });
        })
        .catch(() => {
          if (active) setProgress(null);
        });
    void load();
    const refresh = () => {
      void load();
    };
    window.addEventListener("fc-arena:cosmetics-changed", refresh);
    return () => {
      active = false;
      window.removeEventListener("fc-arena:cosmetics-changed", refresh);
    };
  }, [userId]);
  const activeProgress = progress?.userId === userId ? progress.value : null;
  return (
    <div className="public-player-edition">
      <PlayerIdentityCard player={player} progress={activeProgress} />
      {activeProgress && (
        <p className="community-note">
          {activeProgress.prestige && activeProgress.prestige.badges.length > 0
            ? `${activeProgress.prestige.badges.map((b) => b.label).join(" · ")} — earned exclusively in competition.`
            : "Card level and frame come from verified matches and completed tournaments."}
        </p>
      )}
    </div>
  );
}
