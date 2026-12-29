"use client";
import { useEffect, useState } from "react";
import { authenticatedRequest } from "@/lib/auth-client";
import { cosmeticBadge, cosmeticGlyph, cosmeticTitle } from "@/lib/daily-rewards";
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

function PrestigeIcon({ id }: { id: string }) {
  if (id === "GOLDEN_BOOT") {
    return (
      <svg viewBox="0 0 20 20" width="13" height="13" aria-hidden="true">
        <path d="M4 13.5l2.5-8h3.5l1.2 4.2L17 12v2.5H4v-1z" fill="currentColor" />
      </svg>
    );
  }
  if (id === "GOLDEN_GLOVE") {
    return (
      <svg viewBox="0 0 20 20" width="13" height="13" aria-hidden="true">
        <path d="M6.5 16v-4.5L5 9.6a1.1 1.1 0 011.6-1.5l1 1V4.5a1 1 0 012 0V8h1V3.8a1 1 0 012 0V8h1V4.8a1 1 0 012 0v5.7c0 2.9-1.7 5.5-4.6 5.5H6.5z" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" width="13" height="13" aria-hidden="true">
      <path d="M3 15l1.2-8.2L8 10l2-5 2 5 3.8-3.2L17 15H3z" fill="currentColor" />
    </svg>
  );
}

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
      <div className="edition-portrait">
        {player.avatar && !avatarFailed ? (
          <img
            src={player.avatar}
            alt=""
            onError={() => setAvatarFailed(true)}
          />
        ) : (
          <span>{player.name.slice(0, 2).toUpperCase()}</span>
        )}
        <b className="edition-level">
          {progress ? progress.level : "—"}
          <small>LEVEL</small>
        </b>
      </div>
      <p className="edition-title">
        {customTitleText || progress?.title || "FC ARENA Player"}
      </p>
      {badgeText && (
        <span className="edition-cosmetic">
          {cosmeticGlyph(badgeId)} {badgeText}
        </span>
      )}
      {prestigeBadges.length > 0 && (
        <div className="edition-prestige-row" aria-label="Earned competitive honours">
          {prestigeBadges.slice(0, 3).map((item) => (
            <span key={item.id} className={`edition-prestige-chip tone-${item.tone}`}>
              <PrestigeIcon id={item.id} />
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
