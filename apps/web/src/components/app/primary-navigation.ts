import type {
  FcIconName,
} from '@/components/fc/fc-icons';

export interface PrimaryNavigationItem {
  label: string;
  shortLabel: string;
  href: string;
  icon: FcIconName;
}

export const primaryNavigation:
  PrimaryNavigationItem[] = [
    {
      label: 'HOME',
      shortLabel: 'Home',
      href: '/dashboard',
      icon: 'home',
    },
    {
      label: 'LEAGUE',
      shortLabel: 'League',
      href: '/leagues',
      icon: 'league',
    },
    {
      label: 'COMPETITIONS',
      shortLabel: 'Cups',
      href: '/tournaments',
      icon: 'tournament',
    },
    {
      label: 'FIXTURES',
      shortLabel: 'Matches',
      href: '/fixtures',
      icon: 'fixtures',
    },
    {
      label: 'MORE',
      shortLabel: 'More',
      href: '/more',
      icon: 'more',
    },
  ];

// Keep the existing destinations when Fantasy is disabled or the API is older.
export const mobilePrimaryNavigation = primaryNavigation;

export function getPrimaryNavigation(fantasyEnabled: boolean): PrimaryNavigationItem[] {
  if (!fantasyEnabled) return primaryNavigation;
  return [
    ...primaryNavigation.slice(0, 3),
    { label: 'FANTASY', shortLabel: 'Fantasy', href: '/fantasy', icon: 'sparkle' },
    ...primaryNavigation.slice(3),
  ];
}

export function getActivePrimarySection(
  pathname: string,
) {
  if (pathname === '/dashboard') {
    return '/dashboard';
  }

  if (pathname === '/fantasy' || pathname.startsWith('/fantasy/')) {
    return '/fantasy';
  }

  if (pathname.startsWith('/leagues')) {
    return '/leagues';
  }

  if (pathname.startsWith('/tournaments')) {
    return '/tournaments';
  }

  if (pathname.startsWith('/elite-cup')) {
    return '/tournaments';
  }

  if (pathname.startsWith('/ucl-cup')) {
    return '/tournaments';
  }

  if (
    pathname.startsWith('/fixtures') ||
    pathname.startsWith('/matches')
  ) {
    return '/fixtures';
  }

  return '/more';
}

export function shouldShowPrimaryBottomNavigation(
  pathname: string,
) {
  return pathname.startsWith('/');
}
