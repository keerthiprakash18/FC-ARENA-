type AutoPopupOwner = 'daily-rewards' | 'event-cup';

const POPUP_LOCK_KEY = '__fcArenaAutoPopupOwner';

/**
 * Ensures only one auto-opened dashboard modal (DailyRewards or EventCupPopup)
 * opens automatically per page load. Manual opens are never affected.
 */
export function claimAutoPopupSlot(owner: AutoPopupOwner): boolean {
  if (typeof window === 'undefined') return true;
  const win = window as unknown as Record<string, string | undefined>;
  const existing = win[POPUP_LOCK_KEY];
  if (!existing || existing === owner) {
    win[POPUP_LOCK_KEY] = owner;
    return true;
  }
  return false;
}

export function resetAutoPopupSlot(owner?: AutoPopupOwner): void {
  if (typeof window === 'undefined') return;
  const win = window as unknown as Record<string, string | undefined>;
  if (!owner || win[POPUP_LOCK_KEY] === owner) {
    delete win[POPUP_LOCK_KEY];
  }
}
