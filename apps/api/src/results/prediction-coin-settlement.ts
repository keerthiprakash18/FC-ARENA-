import { creditArenaCoinsIdempotent } from '../experience/coin-economy.js';

type LedgerEntry = { id: string; reference: string; delta: number };

const CREDIT_RE_SUFFIX = /^:r(\d+)$/;

function parseSuffix(reference: string, prefix: string): string | null {
  if (reference === prefix) return '';
  if (!reference.startsWith(`${prefix}:`)) return null;
  const tail = reference.slice(prefix.length);
  return CREDIT_RE_SUFFIX.test(tail) ? tail : null;
}

function nextCreditReference(matchId: string, entries: LedgerEntry[]): {
  alreadyNetCredited: boolean;
  reference: string;
} {
  const creditPrefix = `prediction:${matchId}`;
  const reversalPrefix = `prediction-reversal:${matchId}`;
  const creditSuffixes = new Set<string>();
  const reversalSuffixes = new Set<string>();
  let maxRound = 0;

  for (const entry of entries) {
    const creditSuffix = parseSuffix(entry.reference, creditPrefix);
    if (creditSuffix !== null) {
      creditSuffixes.add(creditSuffix);
      if (creditSuffix) {
        const num = Number.parseInt(creditSuffix.slice(2), 10);
        if (Number.isFinite(num) && num > maxRound) maxRound = num;
      }
      continue;
    }
    const reversalSuffix = parseSuffix(entry.reference, reversalPrefix);
    if (reversalSuffix !== null) {
      reversalSuffixes.add(reversalSuffix);
      if (reversalSuffix) {
        const num = Number.parseInt(reversalSuffix.slice(2), 10);
        if (Number.isFinite(num) && num > maxRound) maxRound = num;
      }
    }
  }

  for (const suffix of creditSuffixes) {
    if (!reversalSuffixes.has(suffix)) {
      return { alreadyNetCredited: true, reference: `${creditPrefix}${suffix}` };
    }
  }

  if (creditSuffixes.size === 0 && reversalSuffixes.size === 0) {
    return { alreadyNetCredited: false, reference: creditPrefix };
  }

  return { alreadyNetCredited: false, reference: `${creditPrefix}:r${maxRound + 1}` };
}

async function listPredictionEntries(
  tx: any,
  userId: string,
  matchId: string,
): Promise<LedgerEntry[] | null> {
  if (typeof tx.arenaCoinEntry?.findMany !== 'function') return null;
  const creditPrefix = `prediction:${matchId}`;
  const reversalPrefix = `prediction-reversal:${matchId}`;
  const rows = await tx.arenaCoinEntry.findMany({
    where: {
      userId,
      OR: [
        { reference: creditPrefix },
        { reference: { startsWith: `${creditPrefix}:r` } },
        { reference: reversalPrefix },
        { reference: { startsWith: `${reversalPrefix}:r` } },
      ],
    },
    select: { id: true, reference: true, delta: true },
  });
  return Array.isArray(rows) ? rows : [];
}

/**
 * Credits a winning match prediction without losing rewards across
 * confirm -> reverse/correct -> reconfirm (A -> B -> A) cycles.
 * Keeps `creditArenaCoinsIdempotent`'s signature untouched.
 */
export async function creditPredictionWinForSettlement(
  tx: any,
  userId: string,
  matchId: string,
  amount: number,
): Promise<boolean> {
  const entries = await listPredictionEntries(tx, userId, matchId);
  if (entries === null) {
    return creditArenaCoinsIdempotent(
      tx,
      userId,
      'PREDICTION_WIN',
      `prediction:${matchId}`,
      amount,
    );
  }

  const next = nextCreditReference(matchId, entries);
  if (next.alreadyNetCredited) return false;
  return creditArenaCoinsIdempotent(
    tx,
    userId,
    'PREDICTION_WIN',
    next.reference,
    amount,
  );
}

/**
 * Reverses the latest unreversed prediction reward for `(userId, matchId)`.
 * Falls back to legacy single-reference lookup when a mock lacks `findMany`.
 */
export async function reversePredictionWinForSettlement(
  tx: any,
  userId: string,
  matchId: string,
  fallbackAmount: number,
): Promise<void> {
  if (
    !userId ||
    !tx.arenaCoinEntry?.create ||
    !tx.playerRewardWallet?.findUnique ||
    !tx.playerRewardWallet?.update
  ) {
    return;
  }

  const creditPrefix = `prediction:${matchId}`;
  const reversalPrefix = `prediction-reversal:${matchId}`;
  const entries = await listPredictionEntries(tx, userId, matchId);

  let paidEntry: { id: string; delta: number } | null = null;
  let reversalRef = reversalPrefix;

  if (entries === null) {
    if (!tx.arenaCoinEntry?.findUnique) return;
    const [legacyCredit, legacyReversal] = await Promise.all([
      tx.arenaCoinEntry.findUnique({
        where: { userId_reference: { userId, reference: creditPrefix } },
        select: { id: true, delta: true },
      }),
      tx.arenaCoinEntry.findUnique({
        where: { userId_reference: { userId, reference: reversalPrefix } },
        select: { id: true },
      }),
    ]);
    if (!legacyCredit || legacyReversal) return;
    paidEntry = legacyCredit;
  } else {
    const reversalSuffixes = new Set<string>();
    const credits: Array<{ suffix: string; round: number; entry: LedgerEntry }> = [];
    for (const entry of entries) {
      const reversalSuffix = parseSuffix(entry.reference, reversalPrefix);
      if (reversalSuffix !== null) {
        reversalSuffixes.add(reversalSuffix);
        continue;
      }
      const creditSuffix = parseSuffix(entry.reference, creditPrefix);
      if (creditSuffix !== null) {
        const round = creditSuffix ? Number.parseInt(creditSuffix.slice(2), 10) : 0;
        credits.push({ suffix: creditSuffix, round: Number.isFinite(round) ? round : 0, entry });
      }
    }
    credits.sort((a, b) => b.round - a.round);
    const unreversed = credits.find((item) => !reversalSuffixes.has(item.suffix));
    if (!unreversed) return;
    paidEntry = unreversed.entry;
    reversalRef = `${reversalPrefix}${unreversed.suffix}`;
  }

  const wallet = await tx.playerRewardWallet.findUnique({
    where: { userId },
    select: { balance: true },
  });
  if (!wallet || !paidEntry) return;
  const paidAmount = paidEntry.delta > 0 ? paidEntry.delta : fallbackAmount;
  if (paidAmount <= 0) return;
  const nextBalance = Math.max(0, wallet.balance - paidAmount);
  const actualDelta = nextBalance - wallet.balance;
  await tx.playerRewardWallet.update({
    where: { userId },
    data: { balance: nextBalance },
    select: { balance: true },
  });
  await tx.arenaCoinEntry.create({
    data: {
      userId,
      kind: 'PREDICTION_REVERSAL',
      reference: reversalRef,
      delta: actualDelta,
      balanceAfter: nextBalance,
    },
  });
}
