export interface PerformanceMatch {
  id: string;
  confirmedAt: string;
  outcome: 'W' | 'D' | 'L';
  teamGoalsFor?: number;
  teamGoalsAgainst?: number;
}

export interface PerformanceDay {
  date: string;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  form: number;
  winRate: number;
  goalBalance: number | null;
}

/** Group only verified, valid results by the viewer's calendar day. Never fill idle days with losses. */
export function performanceDays(
  matches: readonly PerformanceMatch[],
  range: number | null,
  now = new Date(),
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): PerformanceDay[] {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const dateKey = (date: Date) => {
    const parts = formatter.formatToParts(date);
    return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type)!.value).join('-');
  };
  const today = dateKey(now);
  const start = new Date(`${today}T00:00:00Z`);
  if (range !== null) start.setUTCDate(start.getUTCDate() - Math.max(0, range - 1));
  const earliest = range === null ? '' : start.toISOString().slice(0, 10);
  const seen = new Set<string>();
  const days = new Map<string, PerformanceDay>();
  for (const match of matches) {
    const when = new Date(match.confirmedAt);
    if (seen.has(match.id) || !Number.isFinite(when.getTime()) || when > now || !['W', 'D', 'L'].includes(match.outcome)) continue;
    seen.add(match.id);
    const date = dateKey(when);
    if (date < earliest || date > today) continue;
    const day = days.get(date) ?? { date, matches: 0, wins: 0, draws: 0, losses: 0, form: 0, winRate: 0, goalBalance: 0 };
    day.matches++;
    if (match.outcome === 'W') day.wins++;
    else if (match.outcome === 'D') day.draws++;
    else day.losses++;
    const { teamGoalsFor: scored, teamGoalsAgainst: conceded } = match;
    if (typeof scored !== 'number' || typeof conceded !== 'number' || !Number.isInteger(scored) || !Number.isInteger(conceded) || scored < 0 || conceded < 0) day.goalBalance = null;
    else if (day.goalBalance !== null) day.goalBalance += scored - conceded;
    day.form = (day.wins * 3 + day.draws) / (day.matches * 3) * 100;
    day.winRate = day.wins / day.matches * 100;
    days.set(date, day);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function performanceDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
