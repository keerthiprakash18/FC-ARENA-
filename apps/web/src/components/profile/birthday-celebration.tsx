"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { FcDialog } from "@/components/fc/fc-dialog";
import { FcCrest } from "@/components/fc/fc-ui";
import {
  getCurrentUser,
  peekCurrentUser,
  type CurrentUser,
} from "@/lib/auth-client";
import {
  clearBirthdayBannerDismissal,
  dismissBirthdayBanner,
  formatBirthdayOrdinal,
  getBirthdayStatus,
  isBirthdayBannerDismissed,
} from "@/lib/date-of-birth";
import styles from "./birthday-celebration.module.css";

interface BirthDateSavedDetail {
  userId?: string;
  dateOfBirth?: string;
}

function BirthdayCardDialog({
  open,
  playerName,
  playerImageUrl,
  playerCode,
  age,
  showDashboardLink,
  onClose,
}: {
  open: boolean;
  playerName: string;
  playerImageUrl?: string | null;
  playerCode?: string | null;
  age: number | null;
  showDashboardLink: boolean;
  onClose: () => void;
}) {
  const milestoneText =
    age !== null ? `${formatBirthdayOrdinal(age)} Birthday` : "Birthday Matchday";

  return (
    <FcDialog
      open={open}
      title={`Happy Birthday, ${playerName}!`}
      description="A special celebration from FC ARENA for your birthday."
      confirmLabel="Celebrate & Continue"
      hideCancel
      onConfirm={onClose}
      onCancel={onClose}
    >
      <div className={styles.modalCard}>
        <div className={styles.confettiLayer} aria-hidden="true">
          <span className={styles.confettiDot} />
          <span className={styles.confettiDot} />
          <span className={styles.confettiDot} />
          <span className={styles.confettiDot} />
          <span className={styles.confettiDot} />
        </div>
        <div className="relative z-10 grid justify-items-center gap-3">
          <span className={styles.badgePill}>
            <span aria-hidden="true">★</span> {milestoneText}
          </span>
          <div className={styles.crestHalo}>
            <div className={styles.crestInner}>
              <FcCrest
                name={playerName}
                imageUrl={playerImageUrl}
                size="lg"
              />
            </div>
          </div>
          <p className={`text-lg font-extrabold tracking-tight ${styles.lightTextOverride}`}>
            Best wishes on your special day, {playerName}!
          </p>
          <p className={`max-w-md text-sm leading-relaxed ${styles.subText}`}>
            Every goal, comeback, and tournament run hits harder today. Wishing
            you a winning year ahead on and off the virtual pitch.
          </p>
          {playerCode ? (
            <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold text-[var(--theme-primary)]">
              FC ARENA Player · {playerCode}
            </span>
          ) : null}
          {showDashboardLink ? (
            <Link
              href="/dashboard"
              onClick={onClose}
              className="mt-1 inline-flex min-h-10 items-center text-xs font-bold text-sky-300 underline underline-offset-4"
            >
              Open Birthday Spotlight on Home →
            </Link>
          ) : null}
        </div>
      </div>
    </FcDialog>
  );
}

export function BirthdayCelebration({
  currentUser,
  variant = "banner",
  playerName: playerNameProp,
  playerImageUrl: playerImageProp,
  leagueName,
}: {
  currentUser?: CurrentUser;
  variant?: "banner" | "spotlight";
  playerName?: string | null;
  playerImageUrl?: string | null;
  leagueName?: string | null;
}) {
  const pathname = usePathname();
  const [loadedUser, setLoadedUser] = useState<CurrentUser | null>(() =>
    peekCurrentUser(),
  );
  const [savedDobOverride, setSavedDobOverride] = useState<{
    userId: string;
    dateOfBirth: string;
  } | null>(null);
  const [dismissedKey, setDismissedKey] = useState("");
  const [cardOpen, setCardOpen] = useState(false);

  const baseUser = currentUser ?? loadedUser;
  const effectiveDob =
    baseUser && savedDobOverride?.userId === baseUser.id
      ? savedDobOverride.dateOfBirth
      : baseUser?.dateOfBirth;

  const birthday = getBirthdayStatus(effectiveDob);

  useEffect(() => {
    const controller = new AbortController();
    if (!currentUser) {
      void getCurrentUser({ signal: controller.signal })
        .then((value) => {
          if (!controller.signal.aborted) setLoadedUser(value);
        })
        .catch(() => {});
    }
    const onBirthDateSaved = (event: Event) => {
      const detail = (event as CustomEvent<BirthDateSavedDetail>).detail;
      if (!detail?.userId || !detail?.dateOfBirth) return;
      setSavedDobOverride({
        userId: detail.userId,
        dateOfBirth: detail.dateOfBirth,
      });
      const updatedStatus = getBirthdayStatus(detail.dateOfBirth);
      if (updatedStatus.celebrationKey) {
        clearBirthdayBannerDismissal(
          detail.userId,
          updatedStatus.celebrationKey,
        );
        setDismissedKey("");
        setCardOpen(true);
      }
    };
    window.addEventListener("fc-arena:birth-date-saved", onBirthDateSaved);
    return () => {
      controller.abort();
      window.removeEventListener(
        "fc-arena:birth-date-saved",
        onBirthDateSaved,
      );
    };
  }, [currentUser]);

  useEffect(() => {
    if (!baseUser?.id || !birthday.celebrationKey) {
      setDismissedKey("");
      return;
    }
    if (isBirthdayBannerDismissed(baseUser.id, birthday.celebrationKey)) {
      setDismissedKey(birthday.celebrationKey);
    } else {
      setDismissedKey("");
    }
  }, [baseUser?.id, birthday.celebrationKey]);

  if (!baseUser || !birthday.isBirthdayToday || !birthday.celebrationKey) {
    return null;
  }

  // Dashboard already showcases the rich spotlight card; avoid double banners there.
  if (
    variant === "banner" &&
    (pathname === "/dashboard" ||
      pathname === "/profile/date-of-birth" ||
      dismissedKey === birthday.celebrationKey)
  ) {
    return (
      <BirthdayCardDialog
        open={cardOpen}
        playerName={
          playerNameProp ||
          baseUser.player?.identity?.inGameName ||
          baseUser.fullName
        }
        playerImageUrl={playerImageProp ?? baseUser.player?.profileImageUrl}
        playerCode={baseUser.player?.playerCode}
        age={birthday.age}
        showDashboardLink={pathname !== "/dashboard"}
        onClose={() => setCardOpen(false)}
      />
    );
  }

  const displayName =
    playerNameProp ||
    baseUser.player?.identity?.inGameName ||
    baseUser.fullName ||
    "Player";
  const displayAvatar =
    playerImageProp ?? baseUser.player?.profileImageUrl ?? null;
  const ageLabel =
    birthday.age !== null
      ? `${formatBirthdayOrdinal(birthday.age)} Birthday Edition`
      : "Birthday Edition";

  if (variant === "spotlight") {
    return (
      <>
        <section
          aria-label="Birthday celebration spotlight"
          className={styles.birthdaySpotlight}
          data-testid="birthday-spotlight"
        >
          <div className={styles.confettiLayer} aria-hidden="true">
            <span className={styles.confettiDot} />
            <span className={styles.confettiDot} />
            <span className={styles.confettiDot} />
            <span className={styles.confettiDot} />
            <span className={styles.confettiDot} />
          </div>
          <div className="relative z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3.5">
              <div className={styles.crestHalo}>
                <div className={styles.crestInner}>
                  <FcCrest
                    name={displayName}
                    imageUrl={displayAvatar}
                    size="md"
                  />
                </div>
              </div>
              <div className="min-w-0">
                <span className={styles.badgePill}>
                  <span aria-hidden="true">★</span> {ageLabel}
                </span>
                <h2 className={`mt-1.5 text-lg font-extrabold tracking-tight sm:text-xl ${styles.lightTextOverride}`}>
                  Happy Birthday, {displayName}!
                </h2>
                <p className={`mt-0.5 text-xs leading-relaxed sm:text-sm ${styles.subText}`}>
                  {leagueName
                    ? `${leagueName} & FC ARENA wish you a championship birthday.`
                    : "Everyone at FC ARENA wishes you an unforgettable birthday matchday."}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setCardOpen(true)}
                className={styles.celebrationButton}
              >
                Open Birthday Card
              </button>
            </div>
          </div>
        </section>

        <BirthdayCardDialog
          open={cardOpen}
          playerName={displayName}
          playerImageUrl={displayAvatar}
          playerCode={baseUser.player?.playerCode}
          age={birthday.age}
          showDashboardLink={false}
          onClose={() => setCardOpen(false)}
        />
      </>
    );
  }

  return (
    <>
      <aside
        aria-label="Birthday celebration"
        className={styles.birthdayRibbon}
        data-testid="birthday-ribbon"
      >
        <div className={styles.confettiLayer} aria-hidden="true">
          <span className={styles.confettiDot} />
          <span className={styles.confettiDot} />
          <span className={styles.confettiDot} />
          <span className={styles.confettiDot} />
        </div>
        <div className="relative z-10 flex min-w-0 items-center gap-3">
          <span className={styles.badgePill}>
            <span aria-hidden="true">★</span> {ageLabel}
          </span>
          <div className="min-w-0">
            <p className={`truncate text-sm font-extrabold ${styles.lightTextOverride}`}>
              Happy Birthday, {displayName}!
            </p>
            <p className={`truncate text-xs ${styles.subText}`}>
              Your FC ARENA birthday spotlight is live today.
            </p>
          </div>
        </div>
        <div className="relative z-10 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCardOpen(true)}
            className={styles.celebrationButton}
          >
            Celebrate
          </button>
          <button
            type="button"
            aria-label="Dismiss birthday banner"
            onClick={() => {
              dismissBirthdayBanner(baseUser.id, birthday.celebrationKey!);
              setDismissedKey(birthday.celebrationKey!);
            }}
            className={styles.dismissButton}
          >
            Hide
          </button>
        </div>
      </aside>

      <BirthdayCardDialog
        open={cardOpen}
        playerName={displayName}
        playerImageUrl={displayAvatar}
        playerCode={baseUser.player?.playerCode}
        age={birthday.age}
        showDashboardLink={pathname !== "/dashboard"}
        onClose={() => setCardOpen(false)}
      />
    </>
  );
}
