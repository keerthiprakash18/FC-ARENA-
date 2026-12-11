"use client";

import Link from "next/link";
import { useState } from "react";
import { AppShell } from "@/components/app/app-shell";
import {
  FcErrorState,
  FcLoadingScreen,
  FcPageHeader,
} from "@/components/fc/fc-ui";
import { DateOfBirthForm } from "@/components/profile/date-of-birth-form";
import { getCurrentUser, type CurrentUser } from "@/lib/auth-client";
import { useRecoverableLoad } from "@/lib/use-recoverable-load";
import { signedInDestination } from "@/lib/required-profile";

export default function DateOfBirthPage() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [next, setNext] = useState("/dashboard");
  const initialLoad = useRecoverableLoad(async (signal) => {
    const current = await getCurrentUser({ signal });
    if (!signal.aborted) {
      setNext(signedInDestination(current, window.location.search));
      setUser(current);
    }
  });
  if (initialLoad.error)
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} />
      </AppShell>
    );
  if (!user) return <FcLoadingScreen label="Loading your account..." />;
  return (
    <AppShell currentUser={user} playerName={user.player?.identity?.inGameName}>
      <div className="space-y-5">
        <FcPageHeader
          eyebrow="Your account"
          title="Your date of birth"
          subtitle={
            user.dateOfBirth
              ? "Review or update your private account details."
              : "Add your date of birth to continue using FC ARENA."
          }
        />
        <DateOfBirthForm
          key={user.id}
          user={user}
          onSaved={(dateOfBirth) => {
            const updated = { ...user, dateOfBirth };
            setUser(updated);
            setNext(signedInDestination(updated, window.location.search));
          }}
        />
        {user.dateOfBirth ? (
          <div className="flex flex-wrap gap-5">
            <Link
              href={next}
              className="theme-text inline-flex min-h-11 items-center text-sm font-bold"
            >
              {next.startsWith("/leagues")
                ? "Continue to league invite"
                : next === "/profile/complete"
                  ? "Continue to complete your profile"
                  : "Continue to home"}
            </Link>
            <Link
              href="/settings"
              className="theme-muted inline-flex min-h-11 items-center text-sm"
            >
              Account settings
            </Link>
          </div>
        ) : (
          <p role="note" className="theme-muted text-sm">
            You can continue after saving your date of birth. It stays private
            and is not shown on your public profile.
          </p>
        )}
      </div>
    </AppShell>
  );
}
