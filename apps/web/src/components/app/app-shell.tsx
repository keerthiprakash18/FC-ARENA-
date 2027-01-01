'use client';

import { useLeagueRole } from '@/lib/use-league-role';
import { useFantasyAvailability } from '@/lib/use-fantasy-availability';

import { PushSync } from '@/components/notifications/phone-push';
import { PullToRefresh } from '@/components/app/app-refresh';
import { NetworkStatus } from './network-status';
import { DailyRewards } from '@/components/experience/daily-rewards';
import { BirthdayCelebration } from '@/components/profile/birthday-celebration';
import { DateOfBirthReminder } from '@/components/profile/date-of-birth-reminder';
import {RequiredProfileGate} from '@/components/profile/required-profile-gate';
import Link from 'next/link';
import {
  usePathname,
  useRouter,
} from 'next/navigation';
import type {
  ReactNode,
} from 'react';
import {
  useEffect,
  useState,
} from 'react';

import {
  getCurrentUser,
  logoutCurrentUser,
  type CurrentUser,
} from '@/lib/auth-client';
import { resetAutoPopupSlot } from '@/lib/popup-coordinator';

import {
  FC_ARENA_LOGO_DATA_URI,
} from '@/lib/brand-assets';

import {
  AppHeader,
} from './app-header';

import {
  BottomNavigation,
} from './bottom-navigation';

import {
  getActivePrimarySection,
  getPrimaryNavigation,
  shouldShowPrimaryBottomNavigation,
} from './primary-navigation';


interface AppShellProps {
  children: ReactNode;
  playerName?: string | null;
  playerRole?: string | null;
  currentUser?: CurrentUser;
}


type SidebarIconName =
  | 'home'
  | 'league'
  | 'tournament'
  | 'fixtures'
  | 'war'
  | 'award'
  | 'more'
  | 'join'
  | 'create'
  | 'profile'
  | 'help'
  | 'chevron'
  | 'logout';


function getQuickLinks(canManageCompetitions: boolean) {
  return [
    { label: 'Player Journey', href: '/experience', icon: 'award' as const },
    { label: 'Arena Store', href: '/store', icon: 'award' as const },
    { label: 'Official Event Cup', href: '/event-cup', icon: 'award' as const },
    { label: 'FC Mobile Hub', href: '/events', icon: 'more' as const },
    { label: 'Arena Talk', href: '/arena-talk', icon: 'more' as const },
    {
      label: 'Join League',
      href: '/leagues',
      icon: 'join' as const,
    },
    {
      label: canManageCompetitions ? 'Create Tournament' : 'Browse Tournaments',
      href: canManageCompetitions ? '/tournaments/studio' : '/tournaments',
      icon: 'create' as const,
    },
    {
      label: 'View Profile',
      href: '/profile',
      icon: 'profile' as const,
    },
    {
      label: 'Help & Support',
      href: '/help',
      icon: 'help' as const,
    },
  ] as const;
}


function SidebarIcon({
  name,
  className = 'h-[22px] w-[22px]',
}: {
  name:
    SidebarIconName;
  className?: string;
}) {
  if (
    name ===
    'home'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="m3 10.5 9-7 9 7" />
        <path d="M5.5 9.5V21h13V9.5" />
        <path d="M9.5 21v-6h5v6" />
      </svg>
    );
  }

  if (
    name ===
    'league'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="M12 3 4.5 6v5.2c0 4.6 3.1 8 7.5 9.8 4.4-1.8 7.5-5.2 7.5-9.8V6L12 3Z" />
        <path d="M8.5 10.5h7" />
        <path d="M10 7.8h4v5.4h-4z" />
      </svg>
    );
  }

  if (
    name ===
    'tournament'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="M8 4h8v3.3c0 3.3-1.8 5.7-4 6.7-2.2-1-4-3.4-4-6.7V4Z" />
        <path d="M8 6H4.5v1.3c0 2.4 1.5 4.2 4.2 4.7" />
        <path d="M16 6h3.5v1.3c0 2.4-1.5 4.2-4.2 4.7" />
        <path d="M12 14v4" />
        <path d="M8.5 21h7" />
        <path d="M10 18h4" />
      </svg>
    );
  }

  if (
    name ===
    'fixtures'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <rect
          x="3"
          y="5.5"
          width="18"
          height="15.5"
          rx="2.5"
        />
        <path d="M7 3v5" />
        <path d="M17 3v5" />
        <path d="M3 10h18" />
        <path d="m8 15 2 2 5-5" />
      </svg>
    );
  }

  if (
    name ===
    'war'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="m5 4 6.4 6.4" />
        <path d="m19 4-6.4 6.4" />
        <path d="M8.5 7.5 4 12l2 2 4.5-4.5" />
        <path d="M15.5 7.5 20 12l-2 2-4.5-4.5" />
        <path d="m9.5 14.5-5 5" />
        <path d="m14.5 14.5 5 5" />
      </svg>
    );
  }

  if (
    name ===
    'award'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="M8 4h8v3.3c0 3.3-1.8 5.7-4 6.7-2.2-1-4-3.4-4-6.7V4Z" />
        <path d="M8 6H4.5v1.3c0 2.4 1.5 4.2 4.2 4.7" />
        <path d="M16 6h3.5v1.3c0 2.4-1.5 4.2-4.2 4.7" />
        <path d="M12 14v4" />
        <path d="M8.5 21h7" />
        <path d="M10 18h4" />
        <path d="m12 6.1.7 1.45 1.6.23-1.15 1.12.27 1.58L12 9.74l-1.43.74.27-1.58-1.15-1.12 1.6-.23L12 6.1Z" />
      </svg>
    );
  }

  if (
    name ===
    'more'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        className={className}
        aria-hidden="true"
      >
        <circle
          cx="5"
          cy="12"
          r="1.65"
        />
        <circle
          cx="12"
          cy="12"
          r="1.65"
        />
        <circle
          cx="19"
          cy="12"
          r="1.65"
        />
      </svg>
    );
  }

  if (
    name ===
    'join'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <circle
          cx="9"
          cy="8"
          r="3"
        />
        <path d="M3.5 19c.7-3.1 2.6-4.8 5.5-4.8s4.8 1.7 5.5 4.8" />
        <path d="M18 8v6" />
        <path d="M15 11h6" />
      </svg>
    );
  }

  if (
    name ===
    'create'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="M8 4h8v3c0 3-1.8 5.2-4 6.2C9.8 12.2 8 10 8 7V4Z" />
        <path d="M12 13.2V18" />
        <path d="M9 21h6" />
        <path d="M18.5 4.5v5" />
        <path d="M16 7h5" />
      </svg>
    );
  }

  if (
    name ===
    'profile'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <circle
          cx="12"
          cy="8"
          r="3.5"
        />
        <path d="M4.5 20c.9-4 3.4-6 7.5-6s6.6 2 7.5 6" />
      </svg>
    );
  }

  if (
    name ===
    'help'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <circle
          cx="12"
          cy="12"
          r="9"
        />
        <path d="M9.7 9a2.4 2.4 0 0 1 4.7.7c0 1.8-2.4 2.2-2.4 3.8" />
        <path d="M12 17h.01" />
      </svg>
    );
  }

  if (
    name ===
    'logout'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="M10 5H5.5A1.5 1.5 0 0 0 4 6.5v11A1.5 1.5 0 0 0 5.5 19H10" />
        <path d="m14 8 4 4-4 4" />
        <path d="M9 12h9" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}


function mainIconForHref(
  href:
    string,
): SidebarIconName {
  if (href === '/fantasy') return 'award';
  if (
    href ===
    '/dashboard'
  ) {
    return 'home';
  }

  if (
    href ===
    '/leagues'
  ) {
    return 'league';
  }

  if (
    href ===
    '/tournaments'
  ) {
    return 'tournament';
  }

  if (href === '/elite-cup' || href === '/ucl-cup') {
    return 'tournament';
  }

  if (
    href ===
    '/league-war'
  ) {
    return 'war';
  }

  if (
    href ===
    '/fixtures'
  ) {
    return 'fixtures';
  }

  if (
    href ===
    '/awards'
  ) {
    return 'award';
  }

  return 'more';
}


function DesktopNavItem({
  href,
  label,
  icon,
  selected,
}: {
  href: string;
  label: string;
  icon:
    SidebarIconName;
  selected: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={
        selected
          ? 'page'
          : undefined
      }
      data-active={
        selected
          ? 'true'
          : 'false'
      }
      className="theme-nav-item group relative flex h-[56px] items-center gap-4 overflow-hidden rounded-[13px] border px-[17px] text-[15px] font-semibold transition duration-200"
    >
      {selected ? (
        <span className="theme-nav-accent absolute inset-y-2.5 left-0 w-[3px] rounded-r-full" />
      ) : null}

      <span
        className="theme-nav-icon grid h-7 w-7 shrink-0 place-items-center transition duration-200"
      >
        <SidebarIcon
          name={icon}
        />
      </span>

      <span className="truncate">
        {label}
      </span>
    </Link>
  );
}


function QuickActionItem({
  href,
  label,
  icon,
}: {
  href: string;
  label: string;
  icon:
    SidebarIconName;
}) {
  return (
    <Link
      href={href}
      prefetch={false}
      className="theme-quick-action group flex h-[46px] items-center gap-3 rounded-[11px] border px-3.5 text-[14px] font-medium transition duration-200"
    >
      <span className="theme-quick-action-icon grid h-7 w-7 shrink-0 place-items-center transition duration-200">
        <SidebarIcon
          name={icon}
          className="h-[19px] w-[19px]"
        />
      </span>

      <span className="min-w-0 flex-1 truncate">
        {label}
      </span>

      <span className="theme-quick-action-chevron transition duration-200 group-hover:translate-x-0.5">
        <SidebarIcon
          name="chevron"
          className="h-4 w-4"
        />
      </span>
    </Link>
  );
}


export function AppShell({
  children,
  playerName,
  playerRole,
  currentUser,
}: AppShellProps) {
  const leagueRole = useLeagueRole(currentUser, playerRole);
  const fantasyEnabled = useFantasyAvailability();
  const navigationItems = getPrimaryNavigation(fantasyEnabled);
  const pathname =
    usePathname();

  const rootRoute = pathname.split('/')[1];
  const arenaArea = ['leagues', 'tournaments', 'elite-cup', 'ucl-cup', 'league-war', 'fixtures', 'matches'].includes(rootRoute)
    ? 'competition' : ['awards', 'leaderboards'].includes(rootRoute) ? 'honours' : undefined;

  const router =
    useRouter();

  const [
    loggingOut,
    setLoggingOut,
  ] =
    useState(false);

  const [
    profileImage,
    setProfileImage,
  ] =
    useState<{ ownerId: string; url: string | null } | null>(
      null,
    );
  const playerImageUrl = currentUser
    ? profileImage?.ownerId === currentUser.id ? profileImage.url : currentUser.player?.profileImageUrl ?? null
    : profileImage?.url ?? null;
  const rewardUserId=currentUser?.id||profileImage?.ownerId;

  useEffect(() => {
    let active =
      true;

    if (!currentUser) void getCurrentUser()
      .then(
        (
          current,
        ) => {
          if (
            active
          ) {
            setProfileImage({ ownerId: current.id, url: current.player?.profileImageUrl ?? null });
          }
        },
      )
      .catch(
        () =>
          undefined,
      );

    const onProfileImageChanged =
      (
        event:
          Event,
      ) => {
        const detail =
          (
            event as
              CustomEvent<{
                profileImageUrl:
                  string | null;
              }>
          ).detail;

        setProfileImage(previous => ({ ownerId: currentUser?.id ?? previous?.ownerId ?? '', url: detail?.profileImageUrl ?? null }));
      };

    window.addEventListener(
      'fc-arena-profile-image-changed',
      onProfileImageChanged,
    );

    return () => {
      active =
        false;

      window.removeEventListener(
        'fc-arena-profile-image-changed',
        onProfileImageChanged,
      );
    };
  }, [currentUser]);

  const active =
    getActivePrimarySection(
      pathname,
    );

  const showBottomNavigation =
    shouldShowPrimaryBottomNavigation(
      pathname,
    );


  async function logout() {
    if (
      loggingOut
    ) {
      return;
    }

    setLoggingOut(
      true,
    );

    try {
      await logoutCurrentUser();
    } catch {
      // The local access session is cleared by logoutCurrentUser even when
      // the remote cookie request fails, so still leave the protected UI.
    } finally {
      resetAutoPopupSlot();
      router.replace('/login');
      router.refresh();
      setLoggingOut(
        false,
      );
    }
  }



  const resolvedPlayerName =
    playerName ||
    currentUser?.player?.identity?.inGameName ||
    currentUser?.fullName ||
    null;

  const initials =
    (
      resolvedPlayerName ||
      'FC'
    )
      .slice(
        0,
        2,
      )
      .toUpperCase();


  const quickLinks = getQuickLinks(leagueRole !== 'Player');

  return (
    <div className="fc-app-shell min-h-screen" data-arena-area={arenaArea}>
      <PullToRefresh />
      <PushSync />
      {!loggingOut && rewardUserId && pathname === '/dashboard' && <DailyRewards key={rewardUserId} userId={rewardUserId} />}
      <a href="#main-content" className="fc-skip-link">Skip to content</a>
      <aside className="theme-sidebar fc-sidebar-art fixed inset-y-0 left-0 z-40 hidden w-[270px] overflow-hidden border-r lg:flex lg:flex-col">
        <div className="theme-sidebar-divider shrink-0 border-b px-[22px] py-5">
          <Link
            href="/dashboard"
            className="flex min-h-[58px] items-center gap-3.5"
          >
            <span
              className="theme-brand-mark grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-[13px] border shadow-[0_8px_22px_rgba(0,0,0,0.10)]"
              aria-hidden="true"
            >
              <img
                src={FC_ARENA_LOGO_DATA_URI}
                alt=""
                className="h-full w-full object-cover"
              />
            </span>

            <span className="min-w-0">
              <span className="theme-brand-title block text-[22px] font-bold leading-none tracking-[-0.025em]">
                FC <span className="theme-brand-accent">ARENA</span>
              </span>

              <span className="theme-sidebar-muted mt-2 block text-[11px] font-medium tracking-[0.045em]">
                PLAY • COMPETE • BELONG
              </span>
            </span>
          </Link>
        </div>


        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          <p className="theme-sidebar-label px-1 text-[11px] font-semibold uppercase tracking-[0.06em]">
            Main
          </p>

          <nav className="mt-3 space-y-2" aria-label="Primary navigation">
            {navigationItems.map(
              (
                item,
              ) => (
                <DesktopNavItem
                  key={
                    item.href
                  }
                  href={
                    item.href
                  }
                  label={
                    item.shortLabel
                  }
                  icon={
                    mainIconForHref(
                      item.href,
                    )
                  }
                  selected={
                    active ===
                    item.href
                  }
                />
              ),
            )}
          </nav>


          <div className="theme-sidebar-separator my-6 h-px" />


          <p className="theme-sidebar-label px-1 text-[11px] font-semibold uppercase tracking-[0.06em]">
            Quick Actions
          </p>

          <div className="mt-3 space-y-2">
            {quickLinks.map(
              (
                item,
              ) => (
                <QuickActionItem
                  key={
                    item.href +
                    item.label
                  }
                  href={
                    item.href
                  }
                  label={
                    item.label
                  }
                  icon={
                    item.icon
                  }
                />
              ),
            )}
          </div>
        </div>


        <div className="theme-sidebar-footer shrink-0 border-t px-5 pb-4 pt-4">
          <Link
            href="/profile"
            className="theme-user-card group flex items-center gap-3 rounded-[13px] border p-3 transition duration-200"
          >
            <span className="theme-avatar relative grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-xl border text-xs font-semibold">
              {playerImageUrl ? (
                <img
                  src={
                    playerImageUrl
                  }
                  alt={
                    (playerName ||
                      'Player') +
                    ' profile'
                  }
                  className="h-full w-full object-cover"
                />
              ) : (
                initials
              )}

              <span className="theme-online-indicator absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2" />
            </span>

            <span className="min-w-0 flex-1">
              <span className="theme-sidebar-user-name block truncate text-[14px] font-semibold">
                {resolvedPlayerName ||
                  'FC ARENA Player'}
              </span>

              <span className="theme-sidebar-muted mt-0.5 block text-[12px] font-normal">
                {leagueRole}
              </span>
            </span>

            <span className="theme-user-chevron transition duration-200">
              <SidebarIcon
                name="chevron"
                className="h-4 w-4"
              />
            </span>
          </Link>


          <button
            type="button"
            disabled={
              loggingOut
            }
            onClick={() =>
              void logout()
            }
            className="theme-danger-button mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[11px] border bg-transparent px-4 text-[13px] font-semibold transition duration-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <SidebarIcon
              name="logout"
              className="h-[18px] w-[18px]"
            />

            {loggingOut
              ? 'Signing out...'
              : 'Sign Out'}
          </button>


          <div className="mt-4 flex items-end justify-between gap-3 px-1">
            <div>
              <p className="theme-sidebar-muted text-[10px] font-medium">
                FC ARENA v{process.env.NEXT_PUBLIC_FC_ARENA_VERSION ?? 'unknown'}{process.env.NEXT_PUBLIC_FC_ARENA_RELEASE_SHA && process.env.NEXT_PUBLIC_FC_ARENA_RELEASE_SHA !== 'unknown' ? ` · ${process.env.NEXT_PUBLIC_FC_ARENA_RELEASE_SHA.slice(0, 7)}` : ''}
              </p>

              <p className="theme-sidebar-muted mt-1 text-[10px] font-medium tracking-[0.06em]">
                © FC ARENA · MORE THAN A GAME
              </p>
            </div>

          </div>
        </div>
      </aside>


      <div className="premium-shell-content lg:pl-[270px]">
        <AppHeader
          playerName={
            resolvedPlayerName
          }
          playerRole={
            leagueRole
          }
          playerImageUrl={
            playerImageUrl
          }
          onSignOut={() => void logout()}
          signingOut={loggingOut}
        />

        <main id="main-content" tabIndex={-1}
          className={`fc-main mx-auto min-h-[calc(100vh-4.25rem)] w-full max-w-[1440px] px-3.5 pt-3.5 sm:px-5 md:pt-5 lg:px-6 lg:pb-8 lg:pt-5 ${
            showBottomNavigation
              ? 'pb-22'
              : 'pb-6'
          }`}
        >
          <NetworkStatus />
          <DateOfBirthReminder currentUser={currentUser} />
          <BirthdayCelebration
            variant="banner"
            currentUser={currentUser}
            playerName={resolvedPlayerName}
            playerImageUrl={playerImageUrl}
          />
          <RequiredProfileGate currentUser={currentUser}>
            {children}
          </RequiredProfileGate>
        </main>
      </div>


      {showBottomNavigation ? (
        <BottomNavigation
          items={navigationItems}
          active={
            active
          }
        />
      ) : null}
    </div>
  );
}
