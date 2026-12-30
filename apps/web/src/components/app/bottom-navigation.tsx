'use client';

import Link from 'next/link';
import {
  FcIcon,
} from '@/components/fc/fc-icons';

import {
  mobilePrimaryNavigation,
  type PrimaryNavigationItem,
} from './primary-navigation';
import { useSessionNotifications } from './session-shell-provider';

export function BottomNavigation({
  active,
  items = mobilePrimaryNavigation,
}: {
  active: string;
  items?: PrimaryNavigationItem[];
}) {
  const session = useSessionNotifications();
  const unreadMessages = session?.unreadMessages ?? 0;
  return (
    <nav
      className="theme-bottom-nav fixed inset-x-0 bottom-0 z-50 border-t px-1 pb-[env(safe-area-inset-bottom)] lg:hidden"
      aria-label="Primary navigation"
    >
       <div className="premium-primary-grid mx-auto max-w-3xl" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map(
          (
            item,
          ) => {
             const selected =
               active === item.href ||
               (item.href === '/more' &&
                 !items.some(
                   candidate => candidate.href === active,
                 ));

            return (
              <Link
                key={
                  item.href
                }
                href={
                  item.href
                }
                onClick={() => {
                  try {
                    const uiBridge = (window as { FC_ARENA_ANDROID_UI?: { haptic?: (kind: string) => void } }).FC_ARENA_ANDROID_UI;
                    uiBridge?.haptic?.('tick');
                  } catch {
                    // Web-only browsers have no native Android feedback bridge.
                  }
                }}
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
                className="theme-bottom-item relative flex min-h-[62px] min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-semibold transition duration-200"
              >
                <span className="theme-bottom-icon relative grid h-8 w-8 place-items-center rounded-lg">
                  <FcIcon
                    name={
                      item.icon
                    }
                    size={20}
                  />
                  {item.href === '/more' && unreadMessages > 0 ? (
                    <span
                      aria-label={`${unreadMessages} unread direct messages`}
                      className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-sky-400 ring-2 ring-[var(--theme-bg)]"
                    />
                  ) : null}
                </span>

                <span className="max-w-full truncate text-[11px] leading-tight">
                  {
                    item.shortLabel
                  }
                </span>
              </Link>
            );
          },
        )}
      </div>
    </nav>
  );
}
