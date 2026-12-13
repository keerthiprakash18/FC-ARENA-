'use client';

export type MatchScope = 'MY' | 'ALL';
export type FixtureStatusFilter = 'ALL' | 'UPCOMING' | 'LIVE' | 'COMPLETED';
export type FixtureSortOrder = 'earliest' | 'latest';

export interface FixturesViewState {
  scope: MatchScope;
  filter: FixtureStatusFilter;
  selectedTournamentId: string;
  selectedGroupId: string;
  selectedMatchday: string;
  selectedStage: string;
  selectedTeam: string;
  searchQuery: string;
  sortOrder: FixtureSortOrder;
  renderLimit: number;
  expandedResultMatchId: string | null;
  scrollY: number;
}

const PREFIX = 'fc-arena:fixtures-view:';
const memoryFallback = new Map<string, FixturesViewState>();

export function defaultFixturesViewState(): FixturesViewState {
  return {
    scope: 'MY',
    filter: 'ALL',
    selectedTournamentId: 'ALL',
    selectedGroupId: 'ALL',
    selectedMatchday: 'ALL',
    selectedStage: 'ALL',
    selectedTeam: 'ALL',
    searchQuery: '',
    sortOrder: 'earliest',
    renderLimit: 40,
    expandedResultMatchId: null,
    scrollY: 0,
  };
}

function normalizeState(raw: unknown): FixturesViewState {
  const defaults = defaultFixturesViewState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
  const input = raw as Record<string, unknown>;
  const asString = (value: unknown, fallback: string) =>
    typeof value === 'string' && value.length <= 160 ? value : fallback;

  return {
    scope: input.scope === 'ALL' ? 'ALL' : 'MY',
    filter:
      input.filter === 'UPCOMING' ||
      input.filter === 'LIVE' ||
      input.filter === 'COMPLETED'
        ? input.filter
        : 'ALL',
    selectedTournamentId: asString(input.selectedTournamentId, 'ALL'),
    selectedGroupId: asString(input.selectedGroupId, 'ALL'),
    selectedMatchday: asString(input.selectedMatchday, 'ALL'),
    selectedStage: asString(input.selectedStage, 'ALL'),
    selectedTeam: asString(input.selectedTeam, 'ALL'),
    searchQuery: typeof input.searchQuery === 'string' ? input.searchQuery.slice(0, 120) : '',
    sortOrder: input.sortOrder === 'latest' ? 'latest' : 'earliest',
    renderLimit:
      typeof input.renderLimit === 'number' && Number.isFinite(input.renderLimit) && input.renderLimit >= 40
        ? Math.min(2000, Math.floor(input.renderLimit))
        : 40,
    expandedResultMatchId:
      typeof input.expandedResultMatchId === 'string' && input.expandedResultMatchId.length <= 80
        ? input.expandedResultMatchId
        : null,
    scrollY:
      typeof input.scrollY === 'number' && Number.isFinite(input.scrollY) && input.scrollY >= 0
        ? Math.floor(input.scrollY)
        : 0,
  };
}

/** Reads the account-scoped Fixtures scope, filters, and scroll position. */
export function readFixturesViewState(userId: string | null | undefined): FixturesViewState {
  if (!userId || typeof window === 'undefined') return defaultFixturesViewState();
  try {
    const raw = window.sessionStorage.getItem(`${PREFIX}${userId}`);
    if (raw) {
      const parsed = normalizeState(JSON.parse(raw));
      memoryFallback.set(userId, parsed);
      return parsed;
    }
  } catch {
    // Session storage remains optional fallback when restricted in WebViews.
  }
  return memoryFallback.get(userId) ?? defaultFixturesViewState();
}

/** Saves the account-scoped Fixtures scope, filters, and scroll position. */
export function saveFixturesViewState(userId: string | null | undefined, state: FixturesViewState): void {
  if (!userId || typeof window === 'undefined') return;
  const normalized = normalizeState(state);
  memoryFallback.set(userId, normalized);
  try {
    window.sessionStorage.setItem(`${PREFIX}${userId}`, JSON.stringify(normalized));
  } catch {
    // In-memory map still keeps state intact within the active runtime.
  }
}
