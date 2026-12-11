'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { getCurrentUser, type CurrentUser } from '@/lib/auth-client';
import { needsRequiredProfile, signedInDestination } from '@/lib/required-profile';

export function RequiredProfileGate({
  children,
  currentUser,
}: {
  children: ReactNode;
  currentUser?: CurrentUser;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [loaded, setLoaded] = useState<CurrentUser | null>(currentUser ?? null);
  const [checked, setChecked] = useState(Boolean(currentUser));

  useEffect(() => {
    if (currentUser) {
      setLoaded(currentUser);
      setChecked(true);
      return;
    }

    const controller = new AbortController();
    setChecked(false);
    void getCurrentUser({ signal: controller.signal })
      .then((user) => {
        if (!controller.signal.aborted) setLoaded(user);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setChecked(true);
      });

    return () => controller.abort();
  }, [currentUser]);

  const user = currentUser ?? loaded;
  const destination = user ? signedInDestination(user) : '';
  const destinationPath = destination.split('?')[0];

  useEffect(() => {
    if (
      user &&
      needsRequiredProfile(user) &&
      pathname !== destinationPath
    ) {
      router.replace(signedInDestination(user, window.location.search));
    }
  }, [user, pathname, destinationPath, router]);

  if (!checked) {
    return (
      <div
        data-testid="required-profile-checking"
        role="status"
        className="grid min-h-[calc(100vh-10rem)] place-items-center"
      >
        <p className="theme-muted text-sm">Checking your account details...</p>
      </div>
    );
  }

  if (user && needsRequiredProfile(user) && pathname !== destinationPath) {
    const missingDateOfBirth = !user.dateOfBirth;
    return (
      <section
        role="status"
        aria-live="polite"
        className="theme-panel mx-auto grid min-h-64 max-w-xl content-center gap-4 rounded-2xl border p-6"
      >
        <h1 className="theme-text text-xl font-bold">Complete your player profile</h1>
        <p className="theme-muted text-sm">
          {missingDateOfBirth
            ? 'Add your private date of birth to continue. It is used for birthday wishes and is not shown on your public profile.'
            : 'Complete your required account details to continue.'}
        </p>
        <button
          type="button"
          className="theme-primary-button min-h-12 rounded-xl border px-5 py-3 text-sm font-bold"
          onClick={() =>
            router.replace(signedInDestination(user, window.location.search))
          }
        >
          Continue
        </button>
      </section>
    );
  }

  return <>{children}</>;
}
